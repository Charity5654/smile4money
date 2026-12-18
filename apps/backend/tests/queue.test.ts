import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeQueue,
  initializeQueue,
  listDlqEntries,
  startRetryWorker,
  writeToDlq,
} from "../src/queue.js";
import { resetCircuitBreaker } from "../src/services/circuit-breaker.js";

describe("persistent queue", () => {
  beforeEach(async () => {
    process.env.QUEUE_STORE = "memory";
    resetCircuitBreaker();
    await initializeQueue();
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await closeQueue();
    delete process.env.QUEUE_STORE;
  });

  it("stores entries and returns copies", async () => {
    await writeToDlq({ matchId: 1 }, "RPC timeout");

    const [entry] = await listDlqEntries();
    entry.attempts = 10;

    expect((await listDlqEntries())[0].attempts).toBe(0);
  });

  it("updates retry metadata for failed attempts and removes successful retries", async () => {
    await writeToDlq({ matchId: 1 }, "temporary failure");
    const handler = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValue(undefined);
    const stop = startRetryWorker(handler, 1000);

    try {
      await vi.advanceTimersByTimeAsync(1000);
      let [pending] = await listDlqEntries();
      expect(pending.attempts).toBe(1);
      expect(pending.lastAttemptAt).toBe(Date.now());

      await vi.advanceTimersByTimeAsync(1000);
      expect(await listDlqEntries()).toEqual([]);
      expect(handler).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it("pauses retrying after repeated RPC failures open the circuit", async () => {
    await Promise.all(
      Array.from({ length: 5 }, (_, matchId) =>
        writeToDlq({ matchId }, "RPC error"),
      ),
    );
    const handler = vi.fn().mockRejectedValue(new Error("RPC timeout"));
    const stop = startRetryWorker(handler, 100);

    try {
      await vi.advanceTimersByTimeAsync(100);
      expect(handler).toHaveBeenCalledTimes(5);

      await vi.advanceTimersByTimeAsync(100);
      expect(handler).toHaveBeenCalledTimes(5);
    } finally {
      stop();
    }
  });

  describe('DLQ TTL eviction (#36)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    afterEach(() => {
      delete process.env.DLQ_TTL_DAYS;
    });

    it('evicts only entries older than the TTL', async () => {
      const oldEntry = await writeToDlq({ matchId: 1 }, 'old failure');
      const newEntry = await writeToDlq({ matchId: 2 }, 'recent failure');

      await updateDlqEntry(oldEntry.id, { createdAt: Date.now() - 8 * DAY_MS });
      await updateDlqEntry(newEntry.id, { createdAt: Date.now() - 1 * DAY_MS });

      const deletedCount = await evictExpiredDlqEntries(7);
      expect(deletedCount).toBe(1);

      const remaining = await listDlqEntries();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe(newEntry.id);
    });

    it('evicts nothing when all entries are within the TTL', async () => {
      await writeToDlq({ matchId: 1 }, 'recent failure');

      const deletedCount = await evictExpiredDlqEntries(7);
      expect(deletedCount).toBe(0);
      expect(await listDlqEntries()).toHaveLength(1);
    });

    it('uses DLQ_TTL_DAYS from the environment when no ttlDays argument is passed', async () => {
      process.env.DLQ_TTL_DAYS = '1';

      const oldEntry = await writeToDlq({ matchId: 1 }, 'old failure');
      await updateDlqEntry(oldEntry.id, { createdAt: Date.now() - 2 * DAY_MS });

      const deletedCount = await evictExpiredDlqEntries();
      expect(deletedCount).toBe(1);
    });

    it('evicts multiple expired entries in a single pass', async () => {
      const e1 = await writeToDlq({ matchId: 1 }, 'old 1');
      const e2 = await writeToDlq({ matchId: 2 }, 'old 2');
      const e3 = await writeToDlq({ matchId: 3 }, 'recent');

      await updateDlqEntry(e1.id, { createdAt: Date.now() - 10 * DAY_MS });
      await updateDlqEntry(e2.id, { createdAt: Date.now() - 9 * DAY_MS });
      await updateDlqEntry(e3.id, { createdAt: Date.now() - 1 * DAY_MS });

      const deletedCount = await evictExpiredDlqEntries(7);
      expect(deletedCount).toBe(2);

      const remaining = await listDlqEntries();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe(e3.id);
    });

    it('returns 0 when the queue is empty', async () => {
      const deletedCount = await evictExpiredDlqEntries(7);
      expect(deletedCount).toBe(0);
    });
  });
});

describe('parseDlqTtlDays (#36)', () => {
  it('returns the default (7) when unset', () => {
    expect(parseDlqTtlDays(undefined)).toBe(7);
  });

  it('returns the default (7) when blank', () => {
    expect(parseDlqTtlDays('   ')).toBe(7);
  });

  it('parses a valid positive number', () => {
    expect(parseDlqTtlDays('14')).toBe(14);
  });

  it('falls back to the default for a non-numeric value', () => {
    expect(parseDlqTtlDays('abc')).toBe(7);
  });

  it('falls back to the default for zero', () => {
    expect(parseDlqTtlDays('0')).toBe(7);
  });

  it('falls back to the default for a negative value', () => {
    expect(parseDlqTtlDays('-3')).toBe(7);
  });
});

describe('resolveQueueStoreType (#35)', () => {
  it('defaults to sqlite when QUEUE_STORE is unset', () => {
    expect(resolveQueueStoreType(undefined, 'development')).toBe('sqlite');
  });

  it('resolves auto to sqlite', () => {
    expect(resolveQueueStoreType('auto', 'development')).toBe('sqlite');
  });

  it('resolves sqlite to sqlite', () => {
    expect(resolveQueueStoreType('sqlite', 'development')).toBe('sqlite');
  });

  it('resolves mongodb to sqlite (mongoose is not an installed dependency)', () => {
    expect(resolveQueueStoreType('mongodb', 'development')).toBe('sqlite');
  });

  it('resolves memory to memory outside production', () => {
    expect(resolveQueueStoreType('memory', 'development')).toBe('memory');
    expect(resolveQueueStoreType('memory', 'test')).toBe('memory');
    expect(resolveQueueStoreType('memory', undefined)).toBe('memory');
  });

  it('auto-corrects memory to sqlite in production', () => {
    expect(resolveQueueStoreType('memory', 'production')).toBe('sqlite');
  });
});

describe('Job priority levels (#2183)', () => {
  beforeEach(async () => {
    process.env.QUEUE_STORE = 'memory';
    await initializeQueue();
  });

  afterEach(async () => {
    await closeQueue();
  });

  it('defaults priority to medium when not specified', async () => {
    const entry = await writeToDlq({ matchId: 1 }, 'rpc error');
    expect(entry.priority).toBe('medium');
  });

  it('accepts high priority', async () => {
    const entry = await writeToDlq({ matchId: 1 }, 'rpc error', 'high');
    expect(entry.priority).toBe('high');
  });

  it('accepts low priority', async () => {
    const entry = await writeToDlq({ matchId: 1 }, 'rpc error', 'low');
    expect(entry.priority).toBe('low');
  });

  it('orders queue: high before medium before low', async () => {
    // Insert in reverse priority order. Same createdAt is fine because
    // priority takes precedence over insertion time.
    const low  = await writeToDlq({ matchId: 1 }, 'err', 'low');
    const med  = await writeToDlq({ matchId: 2 }, 'err', 'medium');
    const high = await writeToDlq({ matchId: 3 }, 'err', 'high');

    const entries = await listDlqEntries();
    const ids = entries.map(e => e.id);
    expect(ids.indexOf(high.id)).toBeLessThan(ids.indexOf(med.id));
    expect(ids.indexOf(med.id)).toBeLessThan(ids.indexOf(low.id));
  });

  it('processes high-priority entries before lower-priority ones', async () => {
    await writeToDlq({ step: 'low' },  'err', 'low');
    await writeToDlq({ step: 'high' }, 'err', 'high');

    const processed: string[] = [];
    const handler = vi.fn().mockImplementation(async (entry: DlqEntry) => {
      processed.push(entry.priority ?? 'medium');
    });

    const stop = startRetryWorker(handler, 100);
    try {
      await vi.advanceTimersByTimeAsync(100);
    } finally {
      stop();
    }

    expect(processed[0]).toBe('high');
    expect(processed[1]).toBe('low');
  });
});
