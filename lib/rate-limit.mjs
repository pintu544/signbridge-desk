// Scoped in-memory rate limiter. Each scope gets its own bucket map so that,
// e.g., job polling cannot exhaust the realtime-session allowance and one
// clip translation cannot block live translation (documented limits are
// per-scope). Limits reset on process restart; not a distributed limiter.
export function createLimiter({ limit, cap, windowMs = 60_000 }) {
  const buckets = new Map();
  return function limited(ip, now = Date.now()) {
    for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
    if (!buckets.has(ip) && buckets.size >= cap) buckets.delete(buckets.keys().next().value);
    const current = buckets.get(ip);
    if (!current || current.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      return false;
    }
    current.count += 1;
    return current.count > limit;
  };
}
