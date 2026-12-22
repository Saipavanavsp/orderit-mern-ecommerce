import { Queue, Worker } from 'bullmq';
import { rebuildAffinity } from './affinity.js';
import { expireReservations } from './order.service.js';
import { reconcileStock } from './reconcile.js';
import { Delivery, drainMail } from './delivery.js';
import { drainPayments, reconcilePayments } from './payment.service.js';
import { redis } from './cache.js';
import { ApiError } from '../utils/ApiError.js';

const queueName = task => 'orderit-' + (task === 'expire' ? 'expiry' : task);
const handlers = new Map([
  ['mail', [10000, drainMail]],
  ['inbox', [15000, drainPayments]],
  ['expire', [30000, expireReservations]],
  ['recommendations', [900000, rebuildAffinity]],
  ['inventory', [300000, reconcileStock]],
  ['payments', [60000, reconcilePayments]],
]);

export function openQueues(connection) {
  return new Map([...handlers.keys()].map(task => [task, openQueue(connection, task)]));
}

export function openQueue(connection, task = 'expire') {
  const name = queueName(task);
  const queue = new Queue(name, { connection });
  queue.on('error', () => console.error('Queue unavailable'));
  return queue;
}

export function startWorker(connection, owner = 'expire') {
  const name = queueName(owner);
  const worker = new Worker(name, async job => {
    const task = handlers.get(job.name);
    if (!task || job.name !== owner) throw new Error('Unsupported job');
    await task[1]();
  }, { connection, concurrency: 2 });
  worker.on('error', () => console.error('Worker unavailable'));
  worker.on('failed', job => console.error('Job failed', job?.id));
  return worker;
}

export async function schedule(queues) {
  for (const [task, [every]] of handlers) {
    const queue = queues.get(task);
    // Retire the old shared repeat schedules after installing their replacements.
    await queue.upsertJobScheduler(task === 'expire' ? 'sweep' : task, { every }, {
      name: task, data: {}, opts: {
        attempts: 5, backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100, removeOnFail: 500,
      },
    });
    if (task !== 'expire') await queues.get('expire').removeJobScheduler(task);
  }
}

let shared;
export async function jobStatus(req, res) {
  if (req.method === 'POST' && req.params.jobId.startsWith('delivery-')) {
    const reset = await Delivery.updateOne({ _id: req.params.jobId.slice(9), state: 'failed' },
      { $set: { state: 'pending', due: new Date(), attempts: 0 } });
    if (!reset.modifiedCount) throw new ApiError(409, 'No failed delivery');
    return res.json({ success: true, data: { id: req.params.jobId } });
  }
  const dead = await Delivery.find({ state: 'failed' }).select('kind attempts').limit(20).lean();
  const failedDeliveries = dead.map(d => ({ id: 'delivery-' + d._id, name: d.kind, attempts: d.attempts }));
  if (redis?.status !== 'ready') {
    if (req.method !== 'GET') throw new ApiError(503, 'Queue unavailable');
    return res.json({ success: true, data: { enabled: Boolean(redis || dead.length),
      counts: { failed: dead.length }, failures: failedDeliveries, offline: true } });
  }
  shared ||= openQueues(redis);
  if (req.method === 'POST') {
    const [owner, ...parts] = req.params.jobId.split('~');
    const queue = shared.get(parts.length ? owner : 'expire');
    const job = await queue?.getJob(parts.length ? parts.join('~') : owner);
    if (!job || job.name !== (parts.length ? owner : 'expire')) throw ApiError.notFound('Job not found');
    if (await job.getState() !== 'failed') throw new ApiError(409, 'Job is not failed');
    await job.retry();
    return res.json({ success: true, data: { id: job.id } });
  }
  const counts = { failed: dead.length };
  const failures = [];
  await Promise.all([...shared].map(async ([owner, queue]) => {
    const stats = await queue.getJobCounts('waiting', 'active', 'failed', 'completed', 'delayed');
    for (const [key, value] of Object.entries(stats)) counts[key] = (counts[key] || 0) + value;
    for (const j of await queue.getFailed(0, 19)) {
      if (j.name === owner) failures.push({ id: owner === 'expire' ? j.id : owner + '~' + j.id,
        name: j.name, attempts: j.attemptsMade });
    }
  }));
  res.json({ success: true, data: { enabled: true, counts, failures: [...failedDeliveries, ...failures] } });
}
