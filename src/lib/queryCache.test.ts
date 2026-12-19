import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryCache } from './queryCache';

test('QueryCache deduplicates concurrent in-flight requests and serves fresh cache hits', async () => {
  const cache = new QueryCache();
  let calls = 0;

  const fetcher = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return { items: [1, 2, 3], call: calls };
  };

  // Concurrent calls share a single in-flight promise
  const [r1, r2, r3] = await Promise.all([
    cache.fetch('clients:list', fetcher, { staleTimeMs: 60_000 }),
    cache.fetch('clients:list', fetcher, { staleTimeMs: 60_000 }),
    cache.fetch('clients:list', fetcher, { staleTimeMs: 60_000 }),
  ]);

  assert.equal(calls, 1);
  assert.deepEqual(r1, r2);
  assert.deepEqual(r2, r3);

  // Subsequent call within staleTime returns cached value without invoking fetcher
  const r4 = await cache.fetch('clients:list', fetcher, { staleTimeMs: 60_000 });
  assert.equal(calls, 1);
  assert.deepEqual(r4, r1);

  // forceRefresh triggers a fresh fetch
  const r5 = await cache.fetch('clients:list', fetcher, { forceRefresh: true });
  assert.equal(calls, 2);
  assert.equal(r5.call, 2);
});

test('QueryCache supports prefix invalidation and notifies subscribers', () => {
  const cache = new QueryCache();
  let notifications = 0;
  const unsub = cache.subscribe('clients:1', () => {
    notifications += 1;
  });

  cache.set('clients:1', { id: '1' });
  cache.set('clients:2', { id: '2' });
  cache.set('requests:1', { id: 'r1' });
  assert.equal(notifications, 1);

  const removed = cache.invalidatePrefix('clients:');
  assert.equal(removed, 2);
  assert.equal(notifications, 2);
  assert.equal(cache.get('clients:1'), undefined);
  assert.equal(cache.get('clients:2'), undefined);
  assert.deepEqual(cache.get('requests:1'), { id: 'r1' });

  unsub();
  cache.set('clients:1', { id: '1b' });
  assert.equal(notifications, 2);
});
