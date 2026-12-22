import { openQueues, startWorker, schedule } from './services/jobs.js';
import { redis } from './services/cache.js';
import Redis from 'ioredis';
import { connectDB, disconnectDB } from './config/db.js';


if (!process.env.REDIS_URL) throw new Error('REDIS_URL required');
const db = await connectDB();
const hello = await db.connection.db.admin().command({ hello: 1 });
if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Worker requires MongoDB transactions');
const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
connection.on('error', () => console.error('Queue connection failed'));
const queues = openQueues(connection);
await schedule(queues);
const workers = [...queues.keys()].map(task => startWorker(connection, task));
async function shutdown() {
  await Promise.all(workers.map(worker => worker.close()));
  await Promise.all([...queues.values()].map(queue => queue.close()));
  await connection.quit();
  redis?.disconnect();
  await disconnectDB();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
