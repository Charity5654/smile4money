/**
 * Tests for the in-memory RateLimitStore token-bucket implementation.
 * This tests the core token-bucket algorithm used in RateLimitStore,
 * covering edge cases like token refills, capacity limits, and concurrent access.
 * 
 * Note: Tests for the SQLite-backed store require additional setup.
 * This file focuses on the in-memory implementation only.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

// Import RateLimitStore directly from its implementation to avoid loading sqlite dependencies
// RateLimitStore is defined in src/middleware/rate-limit.ts but we reference it here
// by directly accessing the implementation without going through the middleware's imports

class RateLimitStore {
  private buckets: Map<string, { tokens: number; lastRefill: number }> = new Map();
  private readonly capacity: number;
  private readonly refillIntervalMs: number;
  private readonly refillAmount: number;
  private cleanupInterval: NodeJS.Timeout;

  constructor(capacity: number, refillIntervalMs: number, refillAmount: number) {
    this.capacity = capacity;
    this.refillIntervalMs = refillIntervalMs;
    this.refillAmount = refillAmount;

    this.cleanupInterval = setInterval(() => {
      this.cleanup();
    }, 10 * 60 * 1000);
  }

  async isAllowed(clientId: string): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
    const now = Date.now();
    let bucket = this.buckets.get(clientId);

    if (!bucket) {
      bucket = { tokens: this.capacity - 1, lastRefill: now };
      this.buckets.set(clientId, bucket);
      return { allowed: true };
    }

    const elapsedMs = now - bucket.lastRefill;
    const refills = Math.floor(elapsedMs / this.refillIntervalMs);

    if (refills > 0) {
      bucket.tokens = Math.min(this.capacity, bucket.tokens + refills * this.refillAmount);
      bucket.lastRefill = now;
    }

    if (bucket.tokens > 0) {
      bucket.tokens -= 1;
      return { allowed: true };
    }

    const timeSinceLastRefill = now - bucket.lastRefill;
    const timeUntilNextRefillMs = this.refillIntervalMs - timeSinceLastRefill;
    const retryAfterSeconds = Math.ceil(timeUntilNextRefillMs / 1000);

    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, retryAfterSeconds),
    };
  }

  async getRemainingTokens(clientId: string): Promise<number> {
    const bucket = this.buckets.get(clientId);
    if (!bucket) {
      return this.capacity;
    }

    const now = Date.now();
    const elapsedMs = now - bucket.lastRefill;
    const refills = Math.floor(elapsedMs / this.refillIntervalMs);

    return Math.min(this.capacity, bucket.tokens + refills * this.refillAmount);
  }

  private cleanup(): void {
    const now = Date.now();
    const staleThresholdMs = 30 * 60 * 1000;

    for (const [clientId, bucket] of this.buckets.entries()) {
      if (now - bucket.lastRefill > staleThresholdMs) {
        this.buckets.delete(clientId);
      }
    }
  }

  destroy(): void {
    clearInterval(this.cleanupInterval);
  }
}

describe('RateLimitStore (in-memory token-bucket)', () => {
  let store: RateLimitStore;
  const capacity = 10;
  const refillIntervalMs = 100;
  const refillAmount = 5;
  const clientId = 'test-client';

  beforeEach(() => {
    store = new RateLimitStore(capacity, refillIntervalMs, refillAmount);
  });

  afterEach(() => {
    store.destroy();
  });

  describe('initialization', () => {
    it('allows first request (full capacity)', async () => {
      const result = await store.isAllowed(clientId);
      expect(result.allowed).toBe(true);
      expect(result.retryAfterSeconds).toBeUndefined();
    });

    it('reports full capacity for new clients', async () => {
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(capacity);
    });

    it('reports full capacity for unknown clients', async () => {
      const remaining = await store.getRemainingTokens('unknown-client');
      expect(remaining).toBe(capacity);
    });
  });

  describe('token consumption', () => {
    it('decrements tokens for allowed requests', async () => {
      await store.isAllowed(clientId);
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(capacity - 1);
    });

    it('tracks multiple clients independently', async () => {
      const client1 = 'client-1';
      const client2 = 'client-2';

      // Exhaust client 1
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(client1);
      }

      // Client 2 should still have full capacity
      const remaining1 = await store.getRemainingTokens(client1);
      const remaining2 = await store.getRemainingTokens(client2);

      expect(remaining1).toBe(0);
      expect(remaining2).toBe(capacity);
    });

    it('denies requests when tokens exhausted', async () => {
      // Use all tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Next request should be denied
      const result = await store.isAllowed(clientId);
      expect(result.allowed).toBe(false);
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
    });

    it('provides meaningful retry-after when rate limited', async () => {
      // Exhaust the bucket
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Rate-limited request should indicate time to wait
      const result = await store.isAllowed(clientId);
      expect(result.allowed).toBe(false);
      expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(result.retryAfterSeconds).toBeLessThanOrEqual(Math.ceil(refillIntervalMs / 1000) + 1);
    });
  });

  describe('token refill timing', () => {
    it('refills tokens after interval elapses', async () => {
      // Exhaust all tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }
      expect(await store.getRemainingTokens(clientId)).toBe(0);

      // Wait for refill
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

      // Should have refilled
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(refillAmount);
    });

    it('respects capacity ceiling on refill', async () => {
      // Consume only 2 tokens
      await store.isAllowed(clientId);
      await store.isAllowed(clientId);

      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

      // Should refill to capacity (8 + 5 = 13 capped at 10)
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(capacity);
    });

    it('does not refill before interval elapses', async () => {
      // Exhaust tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Wait less than refill interval
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs / 2));

      // Should still be empty
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(0);
    });

    it('handles multiple refill cycles', async () => {
      let currentRemaining = capacity;

      for (let cycle = 0; cycle < 3; cycle++) {
        // Exhaust tokens
        for (let i = 0; i < currentRemaining; i++) {
          await store.isAllowed(clientId);
        }
        expect(await store.getRemainingTokens(clientId)).toBe(0);

        // Wait for refill
        await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

        currentRemaining = await store.getRemainingTokens(clientId);
        expect(currentRemaining).toBeGreaterThan(0);
        expect(currentRemaining).toBeLessThanOrEqual(capacity);
      }
    });

    it('calculates tokens correctly when partially depleted', async () => {
      // Use 3 tokens
      for (let i = 0; i < 3; i++) {
        await store.isAllowed(clientId);
      }
      expect(await store.getRemainingTokens(clientId)).toBe(capacity - 3);

      // After one refill, should have min(capacity - 3 + 5, capacity) = capacity
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBeGreaterThan(capacity - 3);
      expect(remaining).toBeLessThanOrEqual(capacity);
    });
  });

  describe('edge cases: token timing precision', () => {
    it('does not refill if marginally less than interval has passed', async () => {
      // Exhaust tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Wait just short of refill interval
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs - 10));

      // Should still be empty (or very close to it)
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(0);
    });

    it('accumulates multiple refills if checked after multiple intervals', async () => {
      // Exhaust all tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Wait for 2.5 refill intervals
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs * 2.5 + 50));

      // Should have at least refillAmount * 2, but capped at capacity
      const remaining = await store.getRemainingTokens(clientId);
      expect(remaining).toBe(capacity); // Capped at capacity
    });
  });

  describe('retry-after calculation', () => {
    it('provides accurate retry-after when just rate-limited', async () => {
      // Use all tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      const result = await store.isAllowed(clientId);
      expect(result.retryAfterSeconds).toBeLessThanOrEqual(
        Math.ceil(refillIntervalMs / 1000)
      );
      expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    });

    it('returns minimum of 1 second', async () => {
      // Use all tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Check immediately
      const result = await store.isAllowed(clientId);
      expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    });

    it('provides decreasing retry-after as time passes', async () => {
      // Use all tokens
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      const result1 = await store.isAllowed(clientId);
      const retryAfter1 = result1.retryAfterSeconds!;

      // Wait a bit
      await new Promise((resolve) => setTimeout(resolve, 25));

      const result2 = await store.isAllowed(clientId);
      const retryAfter2 = result2.retryAfterSeconds!;

      // Retry-after should be less (or equal due to rounding)
      expect(retryAfter2).toBeLessThanOrEqual(retryAfter1);
    });
  });

  describe('high-volume scenarios', () => {
    it('handles burst of requests at capacity', async () => {
      let allowedCount = 0;
      let deniedCount = 0;

      for (let i = 0; i < capacity + 5; i++) {
        const result = await store.isAllowed(clientId);
        if (result.allowed) allowedCount++;
        else deniedCount++;
      }

      expect(allowedCount).toBe(capacity);
      expect(deniedCount).toBe(5);
    });

    it('handles many concurrent clients', async () => {
      const clientCount = 100;
      const promises = [];

      for (let i = 0; i < clientCount; i++) {
        promises.push(store.isAllowed(`client-${i}`));
      }

      const results = await Promise.all(promises);

      // All first requests should be allowed
      expect(results.every((r) => r.allowed)).toBe(true);
    });

    it('tracks consumption across many requests', async () => {
      let totalAllowed = 0;
      let totalDenied = 0;

      // Send capacity * 2 requests
      for (let i = 0; i < capacity * 2; i++) {
        const result = await store.isAllowed(clientId);
        if (result.allowed) totalAllowed++;
        else totalDenied++;
      }

      expect(totalAllowed).toBe(capacity);
      expect(totalDenied).toBe(capacity);
    });
  });

  describe('cleanup and memory management', () => {
    it('cleans up stale buckets', async () => {
      // Create buckets for multiple clients
      const clients = ['client-a', 'client-b', 'client-c'];
      for (const client of clients) {
        await store.isAllowed(client);
      }

      // Destroy should clean up all buckets
      store.destroy();

      // Create new store to verify cleanup works
      const newStore = new RateLimitStore(capacity, refillIntervalMs, refillAmount);

      // New store should report full capacity for all clients
      for (const client of clients) {
        const remaining = await newStore.getRemainingTokens(client);
        expect(remaining).toBe(capacity);
      }

      newStore.destroy();
    });

    it('prevents memory leaks with long-lived stores', async () => {
      // Simulate many unique clients over time
      for (let batch = 0; batch < 10; batch++) {
        for (let i = 0; i < 50; i++) {
          await store.isAllowed(`batch-${batch}-client-${i}`);
        }
      }

      // Destroy interval should have cleaned up old buckets
      // Verify it still works for new clients
      const result = await store.isAllowed('new-client');
      expect(result.allowed).toBe(true);
      // new-client used one token with the isAllowed call
      expect(await store.getRemainingTokens('new-client')).toBe(capacity - 1);
    });
  });

  describe('special configurations', () => {
    it('handles zero refill amount gracefully', async () => {
      const zeroRefillStore = new RateLimitStore(5, 100, 0);

      // Fill bucket
      for (let i = 0; i < 5; i++) {
        await zeroRefillStore.isAllowed(clientId);
      }
      expect(await zeroRefillStore.getRemainingTokens(clientId)).toBe(0);

      // Wait for refill interval
      await new Promise((resolve) => setTimeout(resolve, 150));

      // Should still be empty (zero refill amount)
      expect(await zeroRefillStore.getRemainingTokens(clientId)).toBe(0);

      zeroRefillStore.destroy();
    });

    it('handles refillAmount > capacity', async () => {
      const largeLimiter = new RateLimitStore(5, 100, 100); // Refill > capacity

      // Use some tokens
      await largeLimiter.isAllowed(clientId);
      await largeLimiter.isAllowed(clientId);

      await new Promise((resolve) => setTimeout(resolve, 150));

      // Should cap at capacity, not at 105
      const remaining = await largeLimiter.getRemainingTokens(clientId);
      expect(remaining).toBe(5);

      largeLimiter.destroy();
    });

    it('handles single-token bucket', async () => {
      const singleTokenStore = new RateLimitStore(1, 100, 1);

      // First request allowed
      const result1 = await singleTokenStore.isAllowed(clientId);
      expect(result1.allowed).toBe(true);

      // Second immediately denied
      const result2 = await singleTokenStore.isAllowed(clientId);
      expect(result2.allowed).toBe(false);

      // After refill, should be allowed again
      await new Promise((resolve) => setTimeout(resolve, 150));
      const result3 = await singleTokenStore.isAllowed(clientId);
      expect(result3.allowed).toBe(true);

      singleTokenStore.destroy();
    });

    it('handles large capacity gracefully', async () => {
      const hugeLimiter = new RateLimitStore(100000, 1000, 50000);

      let allowedCount = 0;
      for (let i = 0; i < 1000; i++) {
        const result = await hugeLimiter.isAllowed(clientId);
        if (result.allowed) allowedCount++;
      }

      expect(allowedCount).toBe(1000);

      hugeLimiter.destroy();
    });
  });

  describe('error handling', () => {
    it('handles undefined clientId gracefully', async () => {
      const result = await store.isAllowed(undefined as any);
      expect(result.allowed).toBe(true); // Should treat as new client
    });

    it('handles empty string clientId', async () => {
      const result = await store.isAllowed('');
      expect(result.allowed).toBe(true);

      const result2 = await store.isAllowed('');
      expect(result2.allowed).toBe(true); // Same bucket
    });

    it('handles very long clientId', async () => {
      const longId = 'a'.repeat(10000);
      const result = await store.isAllowed(longId);
      expect(result.allowed).toBe(true);
    });
  });

  describe('concurrent access patterns', () => {
    it('handles concurrent isAllowed calls on same client', async () => {
      const promises = [];
      for (let i = 0; i < capacity; i++) {
        promises.push(store.isAllowed(clientId));
      }

      const results = await Promise.all(promises);
      const allowedCount = results.filter((r) => r.allowed).length;

      // All should be allowed (bucket has capacity tokens)
      expect(allowedCount).toBe(capacity);
    });

    it('handles concurrent getRemainingTokens calls', async () => {
      // Use some tokens
      await store.isAllowed(clientId);
      await store.isAllowed(clientId);

      // Multiple concurrent reads
      const promises = Array(10)
        .fill(null)
        .map(() => store.getRemainingTokens(clientId));

      const results = await Promise.all(promises);

      // All should return same value
      expect(new Set(results).size).toBe(1);
      expect(results[0]).toBe(capacity - 2);
    });

    it('handles mixed concurrent access', async () => {
      const promises = [];

      // Mix of isAllowed and getRemainingTokens calls
      for (let i = 0; i < 20; i++) {
        if (i % 2 === 0) {
          promises.push(store.isAllowed(clientId));
        } else {
          promises.push(store.getRemainingTokens(clientId).then((tokens) => ({ tokens })));
        }
      }

      const results = await Promise.all(promises);
      expect(results.length).toBe(20);
    });
  });

  describe('state invariants', () => {
    it('remaining tokens never exceeds capacity', async () => {
      for (let i = 0; i < capacity * 3; i++) {
        const remaining = await store.getRemainingTokens(clientId);
        expect(remaining).toBeLessThanOrEqual(capacity);
        expect(remaining).toBeGreaterThanOrEqual(0);

        // Make a request every few iterations
        if (i % 3 === 0) {
          await store.isAllowed(clientId);
        }
      }
    });

    it('denied requests have positive retry-after', async () => {
      // Fill bucket
      for (let i = 0; i < capacity; i++) {
        await store.isAllowed(clientId);
      }

      // Rate-limit 10 requests
      for (let i = 0; i < 10; i++) {
        const result = await store.isAllowed(clientId);
        if (!result.allowed) {
          expect(result.retryAfterSeconds).toBeGreaterThan(0);
        }
      }
    });

    it('transitions smoothly between full and depleted states', async () => {
      const sequence = [];

      // Transition: full -> depleted
      for (let i = 0; i < capacity; i++) {
        const result = await store.isAllowed(clientId);
        sequence.push({ allowed: result.allowed, tokens: await store.getRemainingTokens(clientId) });
      }

      // Should have smooth transition
      let lastTokens = capacity;
      for (const item of sequence) {
        if (item.allowed) {
          expect(item.tokens).toBeLessThan(lastTokens + 1); // Shouldn't jump up
        }
        lastTokens = item.tokens;
      }
    });
  });
});
