import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import os from 'node:os';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
const { app, API, connectTestDb, closeTestDb, createCatalog, createUserAgent, adminRequest } = await import('./tests/helpers/setup.js');
const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.TEST_MONGO_URI = replica.getUri().split('?')[0];
try {
  await connectTestDb('benchmark');
  const { products } = await createCatalog();
  console.log(os.cpus()[0].model, os.totalmem(), process.version, products.length);
  if (process.argv.includes('--commerce')) {
    const { Product } = await import('./models/Product.js');
    const { Order } = await import('./models/Order.js');
    const item = products[0];
    const admin = adminRequest((await createUserAgent({ role: 'admin', admin: true })).agent);
    const shippingAddress = { fullName: 'Test Buyer', phone: '9876543210', line1: 'Test Lane',
      city: 'Pune', state: 'Maharashtra', postalCode: '411001' };
    for (const buyers of [10, 50, 100]) {
      const agents = [];
      for (let i = 0; i < buyers; i++) agents.push((await createUserAgent()).agent);
      const units = buyers / 2;
      await Product.updateOne({ _id: item._id }, { stock: units });
      const before = await Order.countDocuments();
      const start = performance.now();
      await Promise.all(agents.map(agent => agent.post(API + '/cart/items').send({ productId: String(item._id) }).expect(201)));
      const outcomes = await Promise.all(agents.map(async agent => {
        const body = { shippingAddress, paymentMethod: 'cod', checkoutKey: globalThis.crypto.randomUUID() };
        const result = await agent.post(API + '/orders').send(body);
        if (result.status === 201) {
          const again = await agent.post(API + '/orders').send(body).expect(201);
          assert.equal(again.body.data.order._id, result.body.data.order._id);
          return true;
        }
        assert.ok([400,409].includes(result.status), 'Unexpected checkout status ' + result.status);
        return false;
      }));
      const sales = outcomes.filter(Boolean).length;
      assert.equal(sales, units);
      assert.equal((await Product.findById(item._id)).stock, 0);
      assert.equal(await Order.countDocuments() - before, units);
      await admin.get(API + '/admin/analytics/summary').expect(200);
      console.log({ buyers, sales, replays: sales, seconds: (performance.now()-start)/1000 });
    }
  } else {
  const rounds = Number(process.env.BENCH_ROUNDS || 6);
  assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 60);
  const paths = ['/products', '/products/' + products[0].slug, '/ai/search?q=phone%20photography%20under%2020000'];
  if (process.argv.includes('--catalog-only')) paths.pop();
  const stats = () => mongoose.connection.db.admin().serverStatus();
  for (const path of paths) await request(app).get(API + path).expect(200);
  for (const vus of [10, 50, 100]) {
    const samples = [];
    let errors = 0;
    const before = await stats();
    const cpu = process.cpuUsage();
    const start = performance.now();
    await Promise.all(Array.from({ length: vus }, async (_, i) => {
      for (let j = 0; j < rounds; j++) {
        const t = performance.now();
        const result = await request(app).get(API + paths[(i+j)%paths.length]);
        samples.push(performance.now() - t);
        if (result.status !== 200) errors++;
      }
    }));
    const seconds = (performance.now() - start) / 1000;
    const used = process.cpuUsage(cpu);
    const after = await stats();
    console.log('MongoDB query, command deltas and resident MiB', after.opcounters.query - before.opcounters.query,
      after.opcounters.command - before.opcounters.command, after.mem.resident);
    samples.sort((a,b) => a-b);
    const percentile = p => samples[Math.ceil(samples.length * p) - 1];
    console.log(JSON.stringify({ vus, seconds, rps: samples.length / seconds, errors,
      mean: samples.reduce((a,b) => a+b,0) / samples.length,
      p50: percentile(.5), p95: percentile(.95), p99: percentile(.99),
      cpuMs: (used.user + used.system) / 1000, rss: process.memoryUsage().rss }));
    if (errors) process.exitCode = 1;
  }
  }
} finally {
  await closeTestDb();
  await replica.stop();
}
