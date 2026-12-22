import net from 'node:net';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
const { connectTestDb, closeTestDb, createCatalog, createUserAgent, API } = await import('./tests/helpers/setup.js');
const { Delivery, drainMail } = await import('./services/delivery.js');
const { env } = await import('./config/env.js');
const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.TEST_MONGO_URI = db.getUri().split('?')[0];
let outage = true;
const messages = [];
const sink = net.createServer(socket => {
  if (outage) return socket.end('421 temporary failure\r\n');
  socket.setEncoding('utf8');
  socket.write('220 localhost test\r\n');
  let buffer = '', data = false, body = '';
  socket.on('data', chunk => {
    buffer += chunk;
    while (buffer.includes('\r\n')) {
      const end = buffer.indexOf('\r\n');
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (data && line !== '.') {
        body += line + '\n';
        continue;
      }
      if (data) {
        messages.push(body);
        data = false;
      }
      if (line === 'QUIT') return socket.end('221 bye\r\n');
      if (line === 'DATA') data = true;
      socket.write(data ? '354 send\r\n' : '250 OK\r\n');
    }
  });
});
try {
  sink.listen(0, '127.0.0.1');
  await once(sink, 'listening');
  Object.assign(env.smtp, { enabled: true, host: '127.0.0.1', port: sink.address().port,
    user: '', pass: '', from: 'test@example.invalid' });
  await connectTestDb('mail_retry');
  const { products } = await createCatalog();
  const { agent } = await createUserAgent();
  await agent.post(API + '/cart/items').send({ productId: products[0]._id }).expect(201);
  await agent.post(API + '/orders').send({ paymentMethod: 'cod', checkoutKey: crypto.randomUUID(),
    shippingAddress: { fullName: 'Test Buyer', phone: '9876543210', line1: 'Test Lane',
      city: 'Pune', state: 'Maharashtra', postalCode: '411001' } }).expect(201);
  await assert.rejects(drainMail(), /retry scheduled/);
  const row = await Delivery.findOne({ kind: 'confirmation' });
  assert.equal(row.state, 'pending');
  assert.equal(row.attempts, 1);
  assert.ok(row.due > new Date());
  outage = false;
  await Delivery.updateOne({ _id: row._id }, { due: new Date(0) });
  await Promise.all([drainMail(), drainMail()]);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].includes(row._id + '@orderit.local'));
  assert.equal((await Delivery.findById(row._id)).state, 'done');
  console.log('SMTP 421, retry and concurrent delivery passed');
} finally {
  sink.close();
  await closeTestDb();
  await db.stop();
}
