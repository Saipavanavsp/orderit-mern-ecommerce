import { randomUUID } from 'node:crypto';
import { counters } from '../services/cache.js';
import { env } from '../config/env.js';

const operations = new Map(['search', 'chat', 'checkout', 'payments'].map(key => [key, { count: 0, seconds: 0, failures: 0 }]));
let streams = 0;
let requests = 0;
let failures = 0;
let duration = 0;

export function observe(req, res, next) {
  const start = performance.now();
  const requestId = randomUUID();
  res.set('X-Request-ID', requestId);
  const route = req.path.slice(env.apiPrefix.length);
  const operation = route === '/ai/search' ? 'search' : route === '/ai/chat' ? 'chat' :
    route === '/orders' && req.method === 'POST' ? 'checkout' :
      route.startsWith('/payments/') || route.endsWith('/pay') ? 'payments' : null;
  if (route.endsWith('/events')) {
    streams++;
    res.once('close', () => { streams--; });
  }
  res.once('finish', () => {
    const ms = performance.now() - start;
    if (operation) {
      const stats = operations.get(operation);
      stats.count++;
      stats.seconds += ms / 1000;
      if (res.statusCode >= 400) stats.failures++;
    }
    requests++;
    if (res.statusCode >= 500) failures++;
    duration += ms / 1000;
    if (!env.isTest && env.logFormat !== 'none') {
      console.info(JSON.stringify({ requestId, method: req.method, status: res.statusCode, ms }));
    }
  });
  next();
}

export function metrics(req, res) {
  const token = process.env.METRICS_TOKEN;
  if (!token || req.get('authorization') !== 'Bearer ' + token) return res.sendStatus(404);
  res.set('Content-Type', 'text/plain; version=0.0.4').send([
    'orderit_order_streams ' + streams,
    ...Array.from(operations, ([key, value]) => [
      'orderit_' + key + '_requests_total ' + value.count,
      'orderit_' + key + '_seconds_total ' + value.seconds,
      'orderit_' + key + '_errors_total ' + value.failures,
    ]).flat(),
    'orderit_http_requests_total ' + requests,
    'orderit_http_failures_total ' + failures,
    'orderit_http_duration_seconds_total ' + duration,
    ...Object.entries(counters).map(([name, value]) => 'orderit_cache_' + name + '_total ' + value),
    '',
  ].join('\n'));
}
