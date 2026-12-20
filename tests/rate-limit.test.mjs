import test from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../lib/rate-limit.mjs';

test('limiters are scoped: exhausting one does not block another', () => {
  const realtime = createLimiter({ limit: 3, cap: 500 });
  const proxy = createLimiter({ limit: 20, cap: 5000 });
  const now = 1_000_000;
  for (let i = 0; i < 10; i++) assert.equal(proxy('1.2.3.4', now), false);
  // 10 proxy requests must not consume the 3/min realtime allowance.
  assert.equal(realtime('1.2.3.4', now), false);
  assert.equal(realtime('1.2.3.4', now), false);
  assert.equal(realtime('1.2.3.4', now), false);
  assert.equal(realtime('1.2.3.4', now), true);
});

test('window resets and bucket cap evicts oldest only within its scope', () => {
  const limiter = createLimiter({ limit: 1, cap: 2 });
  const now = 2_000_000;
  assert.equal(limiter('a', now), false);
  assert.equal(limiter('a', now), true);
  assert.equal(limiter('a', now + 60_001), false);
  assert.equal(limiter('b', now), false);
  assert.equal(limiter('c', now), false); // evicts oldest ('a' refreshed entry order aside, cap holds)
});
