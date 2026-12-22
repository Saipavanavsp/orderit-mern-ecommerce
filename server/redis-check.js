import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';

if (!/^\d+$/.test(process.argv[2])) throw new Error('Pass the loopback port for a fresh disposable Redis');
process.env.NODE_ENV = 'test';
process.env.ORDERIT_TEST_REDIS = 'redis://127.0.0.1:' + process.argv[2] + '/15';
process.env.REQUESTS_PER_MINUTE = '1000';
const { redis, cached, counters, invalidate } = await import('./services/cache.js');
const { openQueues, startWorker, schedule } = await import('./services/jobs.js');
const { app, API, connectTestDb, closeTestDb, createCatalog, createUserAgent, adminRequest } = await import('./tests/helpers/setup.js');
const { listenForOrders } = await import('./services/orderEvents.js');
const { signAccessToken } = await import('./utils/tokens.js');
const { Order } = await import('./models/Order.js');
const { Product } = await import('./models/Product.js');
const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.TEST_MONGO_URI = replica.getUri().split('?')[0];
let connection, queues, worker, connected;
try {
  if (redis.status !== 'ready') await once(redis, 'ready', { signal: AbortSignal.timeout(3000) });
  assert.equal(await redis.dbsize(), 0, 'Use an empty disposable Redis database 15');
  await connectTestDb('redis_integration');
  connected = true;
  const { products } = await createCatalog();
  await request(app).get(API + '/categories').expect(200);
  await request(app).get(API + '/categories').expect(200);
  assert.equal(counters.hits, 1);
  await invalidate();
  await request(app).get(API + '/categories').expect(200);
  assert.equal(counters.misses, 2);
  const { agent, user } = await createUserAgent();
  const admin = adminRequest((await createUserAgent({ role: 'admin', admin: true })).agent);
  await agent.get(API + '/admin/jobs').expect(403);
  const jobs = API + '/admin/jobs';
  const p = products[0];
  const url = API + '/products/' + p.slug;
  const read = () => request(app).get(url).expect(200);
  const timings = [];
  const baseline = [];
  for (const samples of [baseline, timings]) {
    for (let i = 0; i < 50; i++) {
      if (samples === baseline) await invalidate();
      const start = performance.now();
      const response = await read();
      samples.push(performance.now() - start);
      assert.equal(response.body.data.product.stock, p.stock);
    }
    samples.sort((a,b) => a - b);
  }
  console.log('Detail GET 50 sequential requests, cold / cached p95 ms', baseline[47], timings[47]);
  console.log('Cache counters after controlled requests', counters);
  await agent.post(API + '/cart/items').send({ productId: String(p._id) }).expect(201);
  const placed = await agent.post(API + '/orders').send({ paymentMethod: 'razorpay', shippingAddress: {
    fullName: 'Test Buyer', phone: '9876543210', line1: 'Test Lane', city: 'Pune', state: 'Maharashtra', postalCode: '411001',
  } }).expect(201);
  const id = placed.body.data.order._id;
  assert.equal((await read()).body.data.product.stock, p.stock - 1);
  const listener = listenForOrders();
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    await listener.subscribe('orderit:v2:refresh');
    const response = await fetch('http://127.0.0.1:' + server.address().port + API + '/orders/' + id + '/events', {
      headers: { Authorization: 'Bearer ' + signAccessToken(user) }, signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const signal = async () => new TextDecoder().decode((await reader.read()).value);
    assert.equal(await signal(), 'data: refresh\n\n');
    await redis.publish('orderit:v2:refresh', 'other-process/' + id);
    assert.equal(await signal(), 'data: refresh\n\n');
    listener.disconnect();
    await once(listener, 'end');
    await listener.connect();
    await listener.subscribe('orderit:v2:refresh');
    await redis.publish('orderit:v2:refresh', 'other-process/' + id);
    assert.equal(await signal(), 'data: refresh\n\n');
    await reader.cancel();
    console.log('Pub/sub refresh and reconnect passed');
  } finally {
    listener.disconnect();
    server.closeAllConnections();
    server.close();
  }
  await Order.updateOne({ _id: id }, { expiresAt: new Date(0) });
  await Product.updateOne({ _id: p._id }, { reservedCount: 0 });
  connection = redis.duplicate({ maxRetriesPerRequest: null, enableOfflineQueue: true, commandTimeout: undefined });
  queues = openQueues(connection);
  const queue = queues.get('expire');
  const job = await queue.add('expire', {}, { jobId: 'recovery' });
  worker = startWorker(connection);
  async function wait(state) {
    for (let i = 0; i < 100; i++) {
      if (await job.getState() === state) return;
      await delay(50);
    }
    throw new Error('Expected ' + state + ', got ' + await job.getState());
  }
  await wait('failed');
  const report = await admin.get(jobs).expect(200);
  assert.equal(report.body.data.failures[0].id, job.id);
  await worker.close();
  await Product.updateOne({ _id: p._id }, { reservedCount: 1 });
  await admin.post(jobs + '/' + job.id + '/retry').send({}).expect(200);
  worker = startWorker(connection);
  await wait('completed');
  const recovered = await queue.getJob(job.id);
  console.log('Expiry job processing ms', recovered.finishedOn - recovered.processedOn);
  assert.equal((await Product.findById(p._id)).stock, p.stock);
  assert.equal((await Order.findById(id)).status, 'cancelled');
  assert.equal((await read()).body.data.product.stock, p.stock);
  await schedule(queues);
  await schedule(queues);
  assert.equal(queues.size, 6);
  for (const [task, lane] of queues) {
    assert.equal((await lane.getJobSchedulers()).length, 1);
    assert.equal((await lane.getJobSchedulers())[0].name, task);
  }
  process.env.REQUESTS_PER_MINUTE = '1';
  const limited = await request(app).get(API + '/categories').expect(429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  process.env.REQUESTS_PER_MINUTE = '1000';
  redis.disconnect();
  assert.equal(await cached('offline', async () => 'fallback'), 'fallback');
  for (let i = 0; i < 30; i++) {
    await read();
    await delay(500);
  }
  await redis.connect();
  await invalidate();
  await read();
  const hits = counters.hits;
  await read();
  assert.equal(counters.hits, hits + 1);
  console.log('Redis cache, invalidation, quota, fallback, failure inspection, retry, worker restart and scheduling passed');
} finally {
  await worker?.close();
  if (queues) await Promise.all([...queues.values()].map(q => q.close()));
  connection?.disconnect();
  redis.disconnect();
  if (connected) await closeTestDb();
  await replica.stop();
}
