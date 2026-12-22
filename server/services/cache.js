import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { env } from '../config/env.js';

const testUrl = process.env.ORDERIT_TEST_REDIS;
const url = env.isTest ? (/^redis:\/\/127\.0\.0\.1:\d+\/15$/.test(testUrl) ? testUrl : undefined) : process.env.REDIS_URL;
export const redis = url ? new Redis(url, {
  enableOfflineQueue: false, maxRetriesPerRequest: 1, commandTimeout: 300,
}) : null;
redis?.on('error', () => { counters.errors++; });
export const counters = { hits: 0, misses: 0, errors: 0 };
const generation = 'orderit:v2:catalog:version';
const inflight = new Map();

export function catalogKey(kind, params) {
  const sorted = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));
  return kind + ':' + createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

// Only share concurrent public reads. Never retain resolved values locally.
const pending = new Map();
export function shareRead(key, load) {
  if (!pending.has(key)) {
    const request = Promise.resolve().then(load).finally(() => {
      if (pending.get(key) === request) pending.delete(key);
    });
    pending.set(key, request);
  }
  return pending.get(key);
}

export async function cached(name, load, store = redis) {
  if (!store) return shareRead(name, load);
  let key;
  try {
    const version = await store.get(generation) || '0';
    key = 'orderit:v2:catalog:' + version + ':' + name;
    const value = await store.get(key);
    if (value !== null) {
      const parsed = JSON.parse(value);
      counters.hits++;
      return parsed;
    }
  } catch {
    counters.errors++;
    return shareRead(name, load);
  }
  if (inflight.has(key)) return inflight.get(key);
  counters.misses++;
  const request = Promise.resolve().then(load).then(async value => {
    try {
      await store.set(key, JSON.stringify(value), 'EX', Number(process.env.CACHE_SECONDS) || 60);
    } catch {
      counters.errors++;
    }
    return value;
  }).finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

export async function invalidate(store = redis) {
  pending.clear();
  if (store) await store.incr(generation).catch(() => { counters.errors++; });
}

export const quota = (req, res, next) => countRequests(req, res, next, 'ip', req.ip, Number(process.env.REQUESTS_PER_MINUTE) || 180);

export const endpointQuota = (scope, limit, seconds = 60) => (req, res, next) =>
  countRequests(req, res, next, scope, String(req.user?._id || req.ip), limit, seconds);

async function countRequests(req, res, next, scope, identity, limit, seconds = 60) {
  if (!redis) return next();
  const ip = createHash('sha256').update(identity || '').digest('hex');
  try {
    const [count, ttl] = await redis.eval(
      "local n=redis.call('incr',KEYS[1]) if n==1 then redis.call('expire',KEYS[1],ARGV[1]) end return {n,redis.call('ttl',KEYS[1])}",
      1, 'orderit:v2:' + scope + ':' + ip, seconds,
    );
    if (count > limit) {
      res.set('Retry-After', String(Math.max(1, ttl)));
      return res.status(429).json({ success: false, message: 'Request limit reached' });
    }
  } catch {
    counters.errors++;
  }
  return next();
}
