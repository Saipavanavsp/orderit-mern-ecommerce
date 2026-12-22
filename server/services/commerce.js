import mongoose from 'mongoose';
import { AsyncLocalStorage } from 'node:async_hooks';

mongoose.set('transactionAsyncLocalStorage', true);
const effects = new AsyncLocalStorage();
export function transactional() {
  return Boolean(mongoose.transactionAsyncLocalStorage?.getStore()?.session);
}

export function afterCommit(fn) {
  effects.getStore().push(fn);
}

// Standalone development MongoDB has no transactions. Serialize local writers there.
let tail = Promise.resolve();
export async function commerce(work) {
  const callbacks = [];
  const run = () => {
    callbacks.length = 0; // driver may retry the transaction
    return effects.run(callbacks, work);
  };
  const db = mongoose.connection;
  const hello = await db.db.admin().command({ hello: 1 });
  let result;
  if (hello.setName || hello.msg === 'isdbgrid') {
    result = await db.transaction(run);
  } else {
    const next = tail.then(run);
    tail = next.catch(() => {});
    result = await next;
  }
  for (const fn of callbacks) await fn();
  return result;
}
