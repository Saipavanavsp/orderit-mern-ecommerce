import { catalogKey, cached, invalidate } from '../services/cache.js';

test('public taxonomy reads coalesce, hit, invalidate and degrade on outage', async () => {
  const data = new Map();
  const store = {
    get: async key => data.get(key) ?? null,
    set: async (key, value) => data.set(key, value),
    incr: async key => data.set(key, Number(data.get(key) || 0) + 1),
  };
  let reads = 0;
  const load = async () => ++reads;
  const read = () => cached('categories', load, store);
  expect(await Promise.all([read(), read()])).toEqual([1, 1]);
  expect(await read()).toBe(1);
  await invalidate(store);
  expect(await read()).toBe(2);
  store.get = async () => { throw new Error('offline'); };
  expect(await read()).toBe(3);
});

test('cache keys normalize parameter order and separate pagination and endpoint scope', () => {
  const base = catalogKey('listing', { page: 1, search: 'phone' });
  expect(catalogKey('listing', { search: 'phone', page: 1 })).toBe(base);
  expect(catalogKey('listing', { page: 2, search: 'phone' })).not.toBe(base);
  expect(catalogKey('suggest', { page: 1, search: 'phone' })).not.toBe(base);
  expect(base).not.toContain('phone');
});

test('offline public requests share only in-flight work and respect concurrent writes', async () => {
  let reads = 0;
  const read = () => cached('item', () => ++reads, null);
  const old = [read(), read()];
  await invalidate(null);
  expect(await Promise.all([...old, read()])).toEqual([1, 1, 2]);
  expect(await read()).toBe(3);
  await expect(cached('item', () => { throw Error('offline'); }, null)).rejects.toThrow('offline');
  expect(await read()).toBe(4);
});
