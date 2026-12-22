import { randomUUID } from 'node:crypto';
import { redis } from './cache.js';
import { EventEmitter } from 'node:events';
import { Order } from '../models/Order.js';
import { afterCommit } from './commerce.js';
import { ApiError } from '../utils/ApiError.js';

const changes = new EventEmitter();
const instance = randomUUID();
const topic = 'orderit:v2:refresh';
export function listenForOrders() {
  if (!redis) return;
  const listener = redis.duplicate({ enableOfflineQueue: true, commandTimeout: undefined });
  listener.on('error', () => {});
  listener.on('message', (_, message) => {
    const [origin, id] = message.split('/');
    if (origin !== instance && /^[a-f0-9]{24}$/.test(id)) changes.emit(id);
  });
  listener.subscribe(topic).catch(() => {});
  return listener;
}

export function publishOrderChange(order) {
  const channel = String(order._id);
  afterCommit(() => {
    changes.emit(channel);
    if (redis) void redis.publish(topic, instance + '/' + channel).catch(() => {});
  });
}

// Send only invalidations. The authenticated detail endpoint supplies all order data.
export async function subscribe(req, res) {
  const id = req.params.id;
  const owned = await Order.exists({ _id: id, user: req.user._id });
  if (!owned) throw ApiError.notFound('Order not found');
  if (res.destroyed) return;
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'private, no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  const refresh = () => res.write('data: refresh\n\n');
  changes.on(id, refresh);
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000);
  const renew = setTimeout(() => res.end(), 240000);
  res.once('close', () => {
    clearInterval(heartbeat);
    clearTimeout(renew);
    changes.off(id, refresh);
  });
  refresh();
}
