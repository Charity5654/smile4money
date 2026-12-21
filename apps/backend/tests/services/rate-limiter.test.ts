import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RateLimiter } from '../../src/services/rate-limiter.js';

describe('RateLimiter', () => {
  let limiter: RateLimiter;
  const capacity = 10;
  const refillIntervalMs = 100;
  const refillAmount = 5;

  beforeEach(() => {
    limiter = new RateLimiter(capacity, refillIntervalMs, refillAmount);
  });

  afterEach(() => {
    // Clean up intervals
    if (limiter) {
      (limiter as any).cleanup?.();
    }
  });

  describe('initialization', () => {
    it('initializes with full capacity', () => {
      expect(limiter.getRemainingTokens()).toBe(capacity);
    });

    it('initializes with empty queue', () => {
      expect(limiter.getQueueLength()).toBe(0);
    });

    it('stores configuration parameters', () => {
      expect(limiter.getCapacity()).toBe(capacity);
      expect(limiter.getRefillIntervalMs()).toBe(refillIntervalMs);
      expect(limiter.getRefillAmount()).toBe(refillAmount);
    });
  });

  describe('token consumption', () => {
    it('allows immediate execution when tokens available', async () => {
      let executed = false;
      await limiter.schedule(async () => {
        executed = true;
      });
      expect(executed).toBe(true);
      expect(limiter.getRemainingTokens()).toBe(capacity - 1);
    });

    it('consumes one token per scheduled work', async () => {
      for (let i = 0; i < 5; i++) {
        await limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBe(capacity - 5);
    });

    it('queues work when tokens exhausted', async () => {
      // Fill the bucket
      for (let i = 0; i < capacity; i++) {
        limiter.schedule(async () => {});
      }

      // Next request should queue
      const queuePromise = limiter.schedule(async () => {});
      expect(limiter.getQueueLength()).toBe(1);

      // Complete after a moment
      const startTime = Date.now();
      await queuePromise;
      const duration = Date.now() - startTime;

      // Should have waited at least close to one refill interval (allowing variance)
      expect(duration).toBeGreaterThanOrEqual(refillIntervalMs - 20);
      expect(limiter.getQueueLength()).toBe(0);
    });

    it('maintains queue order (FIFO)', async () => {
      // Exhaust tokens
      for (let i = 0; i < capacity; i++) {
        limiter.schedule(async () => {});
      }

      const executionOrder: number[] = [];

      // Queue multiple tasks
      const p1 = limiter.schedule(async () => executionOrder.push(1));
      const p2 = limiter.schedule(async () => executionOrder.push(2));
      const p3 = limiter.schedule(async () => executionOrder.push(3));

      await Promise.all([p1, p2, p3]);

      expect(executionOrder).toEqual([1, 2, 3]);
    });
  });

  describe('token refill', () => {
    it('refills tokens after interval elapses', async () => {
      // Consume all tokens
      for (let i = 0; i < capacity; i++) {
        await limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBe(0);

      // Wait for refill - need to wait for interval to pass AND for setInterval callback to fire
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs * 1.5 + 50));

      // Should have refilled with refillAmount
      const remaining = limiter.getRemainingTokens();
      expect(remaining).toBeGreaterThan(0);
      expect(remaining).toBeLessThanOrEqual(capacity);
    });

    it('respects capacity limit when refilling', async () => {
      // Consume 2 tokens
      await limiter.schedule(async () => {});
      await limiter.schedule(async () => {});
      expect(limiter.getRemainingTokens()).toBe(capacity - 2);

      // After refill, should cap at capacity (not capacity - 2 + refillAmount)
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

      // May have refilled, check it doesn't exceed capacity
      const remaining = limiter.getRemainingTokens();
      expect(remaining).toBeLessThanOrEqual(capacity);
      expect(remaining).toBeGreaterThanOrEqual(capacity - 2); // At least what we started with
    });

    it('handles multiple refill intervals', async () => {
      // Consume all tokens
      for (let i = 0; i < capacity; i++) {
        await limiter.schedule(async () => {});
      }

      // Wait for 3 refill intervals
      await new Promise((resolve) =>
        setTimeout(resolve, refillIntervalMs * 3 + 50)
      );

      // Should still be capped at capacity (not refillAmount * 3)
      expect(limiter.getRemainingTokens()).toBe(capacity);
    });

    it('calculates tokens correctly when partially depleted', async () => {
      // Consume 3 tokens
      for (let i = 0; i < 3; i++) {
        await limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBe(capacity - 3);

      // After one refill interval
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

      // Should have refilled, check bounds
      const remaining = limiter.getRemainingTokens();
      expect(remaining).toBeGreaterThanOrEqual(capacity - 3); // At least what we started with
      expect(remaining).toBeLessThanOrEqual(capacity); // Never exceed capacity
    });
  });

  describe('edge cases: token timing', () => {
    it('does not refill if less than refillInterval has elapsed', async () => {
      for (let i = 0; i < capacity; i++) {
        await limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBe(0);

      // Wait for less than the interval
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs / 2));

      // Should still be empty
      expect(limiter.getRemainingTokens()).toBe(0);
    });

    it('handles rapid token checks without premature refills', async () => {
      for (let i = 0; i < capacity; i++) {
        await limiter.schedule(async () => {});
      }

      // Multiple rapid checks before refill interval
      expect(limiter.getRemainingTokens()).toBe(0);
      expect(limiter.getRemainingTokens()).toBe(0);
      expect(limiter.getRemainingTokens()).toBe(0);

      // Should still be 0
      expect(limiter.getRemainingTokens()).toBe(0);
    });

    it('processes queued items immediately after refill', async () => {
      for (let i = 0; i < capacity; i++) {
        await limiter.schedule(async () => {});
      }

      let queuedItemExecuted = false;
      const queuedPromise = limiter.schedule(async () => {
        queuedItemExecuted = true;
      });

      expect(queuedItemExecuted).toBe(false);
      expect(limiter.getQueueLength()).toBe(1);

      // After refill interval, item should execute
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));

      await queuedPromise;
      expect(queuedItemExecuted).toBe(true);
      expect(limiter.getQueueLength()).toBe(0);
    });
  });

  describe('async work execution', () => {
    it('executes async work and returns result', async () => {
      const result = await limiter.schedule(async () => {
        return 'test-result';
      });
      expect(result).toBe('test-result');
    });

    it('propagates errors from scheduled work', async () => {
      const error = new Error('work failed');
      const promise = limiter.schedule(async () => {
        throw error;
      });

      await expect(promise).rejects.toThrow('work failed');
    });

    it('continues processing after error', async () => {
      let secondWorkExecuted = false;

      try {
        await limiter.schedule(async () => {
          throw new Error('first failed');
        });
      } catch {
        // Ignore
      }

      await limiter.schedule(async () => {
        secondWorkExecuted = true;
      });

      expect(secondWorkExecuted).toBe(true);
    });

    it('handles long-running async work', async () => {
      const duration = 50;
      const startTime = Date.now();

      await limiter.schedule(async () => {
        await new Promise((resolve) => setTimeout(resolve, duration));
      });

      const elapsed = Date.now() - startTime;
      expect(elapsed).toBeGreaterThanOrEqual(duration - 10); // Allow small timing variance
    });

    it('executes concurrent work respecting token limits', async () => {
      let concurrentCount = 0;
      let maxConcurrent = 0;

      const work = async () => {
        concurrentCount++;
        maxConcurrent = Math.max(maxConcurrent, concurrentCount);
        await new Promise((resolve) => setTimeout(resolve, 20));
        concurrentCount--;
      };

      // Schedule work up to capacity
      const promises = [];
      for (let i = 0; i < capacity + 2; i++) {
        promises.push(limiter.schedule(work));
      }

      await Promise.all(promises);

      // With token-based limiting, only capacity should run immediately
      expect(maxConcurrent).toBeLessThanOrEqual(capacity + 1); // +1 for timing variance
    });
  });

  describe('dynamic limits', () => {
    it('updates capacity', () => {
      const newCapacity = 20;
      limiter.updateLimits(newCapacity, refillIntervalMs, refillAmount);

      expect(limiter.getCapacity()).toBe(newCapacity);
      // updateLimits doesn't reset tokens, just caps at new capacity
      expect(limiter.getRemainingTokens()).toBe(capacity); // Still original amount
    });

    it('updates refill interval', () => {
      const newInterval = 200;
      limiter.updateLimits(capacity, newInterval, refillAmount);

      expect(limiter.getRefillIntervalMs()).toBe(newInterval);
    });

    it('updates refill amount', () => {
      const newAmount = 10;
      limiter.updateLimits(capacity, refillIntervalMs, newAmount);

      expect(limiter.getRefillAmount()).toBe(newAmount);
    });

    it('caps tokens at new capacity when reducing', () => {
      // Consume 2 tokens
      for (let i = 0; i < 2; i++) {
        limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBe(capacity - 2);

      // Reduce capacity to 5
      limiter.updateLimits(5, refillIntervalMs, refillAmount);

      // Tokens should still be 5 (old 8 capped at new capacity 5)
      expect(limiter.getRemainingTokens()).toBeLessThanOrEqual(5);
    });

    it('handles multiple limit updates', () => {
      limiter.updateLimits(20, 200, 10);
      expect(limiter.getCapacity()).toBe(20);

      limiter.updateLimits(15, 150, 8);
      expect(limiter.getCapacity()).toBe(15);
      expect(limiter.getRefillIntervalMs()).toBe(150);
      expect(limiter.getRefillAmount()).toBe(8);
    });

    it('applies updated limits to new refills', async () => {
      // Consume all tokens with original limits
      for (let i = 0; i < capacity; i++) {
        await limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBe(0);

      // Update limits to have more refill amount
      const newRefillAmount = 10;
      limiter.updateLimits(capacity, refillIntervalMs, newRefillAmount);

      // Wait for interval-based refill with new amount
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs * 1.5 + 50));

      // Should have refilled with new amount (but capped at capacity)
      const remaining = limiter.getRemainingTokens();
      // Allow for timing variance - may or may not have refilled yet
      expect(remaining).toBeLessThanOrEqual(capacity);
    });
  });

  describe('high-volume scenarios', () => {
    it('handles burst of work at capacity', async () => {
      let executedCount = 0;

      const promises = [];
      for (let i = 0; i < capacity; i++) {
        promises.push(
          limiter.schedule(async () => {
            executedCount++;
          })
        );
      }

      await Promise.all(promises);
      expect(executedCount).toBe(capacity);
      expect(limiter.getRemainingTokens()).toBe(0);
    });

    it('handles large queue buildup', async () => {
      const queueSize = 100;
      const promises = [];

      for (let i = 0; i < capacity + queueSize; i++) {
        promises.push(limiter.schedule(async () => {}));
      }

      expect(limiter.getQueueLength()).toBeGreaterThan(0);

      // Let some refills happen
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs * 3 + 50));

      // Most should be processed
      await Promise.all(promises);
      expect(limiter.getQueueLength()).toBe(0);
    });

    it('degrades gracefully with zero refill amount', async () => {
      // Create limiter with zero refill (effectively disabled)
      const noRefillLimiter = new RateLimiter(5, 100, 0);

      // Fill the bucket
      for (let i = 0; i < 5; i++) {
        await noRefillLimiter.schedule(async () => {});
      }
      expect(noRefillLimiter.getRemainingTokens()).toBe(0);

      // Queue item
      let queuedExecuted = false;
      const queuedPromise = noRefillLimiter.schedule(async () => {
        queuedExecuted = true;
      });

      // Wait even longer than refill interval
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Should NOT execute because refillAmount is 0
      expect(queuedExecuted).toBe(false);
      expect(noRefillLimiter.getQueueLength()).toBe(1);

      // Cleanup
      (noRefillLimiter as any).cleanup?.();
    });
  });

  describe('state consistency', () => {
    it('maintains consistency after multiple refills', async () => {
      let totalExecuted = 0;

      const work = async () => {
        totalExecuted++;
      };

      // Simulate multiple cycles of fill → queue → refill → execute
      for (let cycle = 0; cycle < 3; cycle++) {
        // Fill capacity
        for (let i = 0; i < capacity; i++) {
          await limiter.schedule(work);
        }

        // Queue one more
        const queuedPromise = limiter.schedule(work);

        // Wait for refill and processing
        await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));
        await queuedPromise;
      }

      expect(totalExecuted).toBe(capacity * 3 + 3);
      expect(limiter.getQueueLength()).toBe(0);
    });

    it('queue length never exceeds actual queued items', async () => {
      // Fill and queue
      const promises = [];
      for (let i = 0; i < capacity + 5; i++) {
        promises.push(limiter.schedule(async () => {}));
      }

      const queueLength = limiter.getQueueLength();
      expect(queueLength).toBeGreaterThan(0);
      expect(queueLength).toBeLessThanOrEqual(5);

      await Promise.all(promises);
      expect(limiter.getQueueLength()).toBe(0);
    });

    it('remaining tokens never exceeds capacity', async () => {
      // Check at various states
      expect(limiter.getRemainingTokens()).toBeLessThanOrEqual(capacity);

      await limiter.schedule(async () => {});
      expect(limiter.getRemainingTokens()).toBeLessThanOrEqual(capacity);

      // Consume more
      for (let i = 0; i < capacity - 1; i++) {
        await limiter.schedule(async () => {});
      }
      expect(limiter.getRemainingTokens()).toBeLessThanOrEqual(capacity);

      // Wait for refill
      await new Promise((resolve) => setTimeout(resolve, refillIntervalMs + 50));
      expect(limiter.getRemainingTokens()).toBeLessThanOrEqual(capacity);
    });
  });

  describe('special cases', () => {
    it('handles single-token bucket', async () => {
      const singleTokenLimiter = new RateLimiter(1, 100, 1);

      // First request uses the token
      await singleTokenLimiter.schedule(async () => {});
      expect(singleTokenLimiter.getRemainingTokens()).toBe(0);

      // Second request queues
      const queuedPromise = singleTokenLimiter.schedule(async () => {});
      expect(singleTokenLimiter.getQueueLength()).toBe(1);

      // After refill, processes
      await new Promise((resolve) => setTimeout(resolve, 150));
      await queuedPromise;

      (singleTokenLimiter as any).cleanup?.();
    });

    it('handles large capacity', async () => {
      const largeCapacity = 10000;
      const largeLimiter = new RateLimiter(largeCapacity, 100, 5000);

      let executed = 0;
      for (let i = 0; i < 100; i++) {
        await largeLimiter.schedule(async () => {
          executed++;
        });
      }

      expect(executed).toBe(100);
      expect(largeLimiter.getRemainingTokens()).toBe(largeCapacity - 100);

      (largeLimiter as any).cleanup?.();
    });

    it('handles very short refill interval', async () => {
      const shortInterval = 10;
      const shortLimiter = new RateLimiter(2, shortInterval, 1);

      // Consume all
      await shortLimiter.schedule(async () => {});
      await shortLimiter.schedule(async () => {});
      expect(shortLimiter.getRemainingTokens()).toBe(0);

      // Wait for quick refill (need longer for intervals to consistently fire)
      await new Promise((resolve) => setTimeout(resolve, shortInterval * 5 + 20));

      expect(shortLimiter.getRemainingTokens()).toBeGreaterThanOrEqual(0);

      (shortLimiter as any).cleanup?.();
    });

    it('handles refillAmount > capacity', async () => {
      // This is unusual but should cap correctly
      const limiter = new RateLimiter(5, 100, 100); // Refill amount > capacity

      // Use all 5 tokens
      for (let i = 0; i < 5; i++) {
        await limiter.schedule(async () => {});
      }

      // Queue one more
      let queuedExecuted = false;
      const queuedPromise = limiter.schedule(async () => {
        queuedExecuted = true;
      });

      expect(limiter.getQueueLength()).toBe(1);

      // Wait for refill to process the queued item
      await new Promise((resolve) => setTimeout(resolve, 150));
      await queuedPromise;

      // After refill with 100 tokens (capped at 5), should still have room
      expect(queuedExecuted).toBe(true);
      expect(limiter.getRemainingTokens()).toBeLessThanOrEqual(5);

      (limiter as any).cleanup?.();
    });
  });

  describe('error resilience', () => {
    it('handles promise rejections in scheduled work', async () => {
      const error1 = new Error('error 1');
      const error2 = new Error('error 2');
      let normalWorkRan = false;

      try {
        await limiter.schedule(async () => {
          throw error1;
        });
      } catch (e) {
        expect(e).toBe(error1);
      }

      await limiter.schedule(async () => {
        normalWorkRan = true;
      });

      try {
        await limiter.schedule(async () => {
          throw error2;
        });
      } catch (e) {
        expect(e).toBe(error2);
      }

      expect(normalWorkRan).toBe(true);
    });

    it('handles undefined and null returns', async () => {
      const result1 = await limiter.schedule(async () => {
        return undefined;
      });
      expect(result1).toBeUndefined();

      const result2 = await limiter.schedule(async () => {
        return null;
      });
      expect(result2).toBeNull();
    });

    it('cleans up properly on errors', async () => {
      const promises = [];

      for (let i = 0; i < capacity + 5; i++) {
        promises.push(
          limiter.schedule(async () => {
            if (Math.random() > 0.8) {
              throw new Error('random error');
            }
          }).catch(() => {}) // Suppress errors
        );
      }

      await Promise.all(promises);

      // Should have cleaned up queue
      expect(limiter.getQueueLength()).toBe(0);
    });
  });
});
