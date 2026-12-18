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
});
