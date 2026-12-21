/**
 * Dead-letter queue (DLQ) for failed oracle submissions.
 *
 * Failed submissions are persisted using a PersistentQueueStore. The retry
 * worker processes entries periodically and emits the queue depth for monitoring.
 */

import logger from "./logger.js";
import { getCircuitBreaker, CircuitState } from "./services/circuit-breaker.js";
import { InMemoryQueueStore } from "./store/in-memory-queue-store.js";
import { MongoDBQueueStore } from "./store/mongodb-queue-store.js";
import { SQLiteQueueStore } from "./store/sqlite-queue-store.js";
import type {
  DlqEntry,
  PersistentQueueStore,
} from "./store/persistent-queue-store.js";

export type { DlqEntry };

let queueStore: PersistentQueueStore | null = null;
let retryInterval: NodeJS.Timeout | null = null;

export async function initializeQueue(): Promise<void> {
  const storeType = process.env.QUEUE_STORE || "auto";

  if (storeType === "auto") {
    queueStore = process.env.MONGODB_URL
      ? new MongoDBQueueStore()
      : new SQLiteQueueStore();
  } else if (storeType === "mongodb") {
    queueStore = new MongoDBQueueStore();
  } else if (storeType === "sqlite") {
    queueStore = new SQLiteQueueStore();
  } else if (storeType === "memory") {
    queueStore = new InMemoryQueueStore();
  } else {
    throw new Error(`Invalid QUEUE_STORE value: ${storeType}`);
  }

function computeSuccessRate(): number {
  const total = queueMetrics.processed + queueMetrics.failed;
  return total === 0 ? 1 : queueMetrics.processed / total;
}

/** Record that an entry was added to the queue. */
export function recordQueueEnqueue(): void {
  queueMetrics.updatedAt = Date.now();
}

/** Record that an entry was successfully processed and removed. */
export function recordQueueProcessed(): void {
  queueMetrics.processed += 1;
  queueMetrics.updatedAt = Date.now();
}

/** Record that processing an entry failed. */
export function recordQueueFailed(): void {
  queueMetrics.failed += 1;
  queueMetrics.updatedAt = Date.now();
}

/**
 * Recompute the depth and oldest-entry-age gauges from the store.
 * Safe to call when the store is not initialised (leaves gauges untouched).
 */
export async function refreshQueueMetrics(): Promise<void> {
  if (!queueStore) return;
  try {
    const entries = await queueStore.getAll();
    const now = Date.now();
    queueMetrics.depth = entries.length;
    queueMetrics.oldestEntryAgeMs =
      entries.length === 0
        ? 0
        : now - Math.min(...entries.map((entry) => entry.createdAt));
    queueMetrics.retryCountHistogram = computeRetryCountHistogram(entries);
    queueMetrics.updatedAt = now;
  } catch (err) {
    logger.error({ err: String(err) }, "oracle_queue: metrics refresh failed");
  }
}

/** Return a snapshot of the current queue metrics. */
export function getQueueMetrics(): QueueMetricsSnapshot {
  return {
    depth: queueMetrics.depth,
    oldestEntryAgeMs: queueMetrics.oldestEntryAgeMs,
    processed: queueMetrics.processed,
    failed: queueMetrics.failed,
    successRate: computeSuccessRate(),
    retryCountHistogram: {
      buckets: queueMetrics.retryCountHistogram.buckets.map((b) => ({ ...b })),
      sum: queueMetrics.retryCountHistogram.sum,
      count: queueMetrics.retryCountHistogram.count,
    },
    updatedAt: queueMetrics.updatedAt,
  };
}

/**
 * Compute the retry-count histogram directly from the active queue store.
 * Returns an empty histogram when the store is not initialised.
 */
export async function getRetryCountHistogram(): Promise<RetryCountHistogram> {
  if (!queueStore) return emptyRetryCountHistogram();
  try {
    const entries = await queueStore.getAll();
    return computeRetryCountHistogram(entries);
  } catch (err) {
    logger.error(
      { err: String(err) },
      "oracle_queue: retry histogram computation failed",
    );
    return emptyRetryCountHistogram();
  }
}

/** Reset all queue metrics (used by tests). */
export function resetQueueMetrics(): void {
  queueMetrics.depth = 0;
  queueMetrics.oldestEntryAgeMs = 0;
  queueMetrics.processed = 0;
  queueMetrics.failed = 0;
  queueMetrics.retryCountHistogram = emptyRetryCountHistogram();
  queueMetrics.updatedAt = Date.now();
}

const DEFAULT_QUEUE_METRICS_INTERVAL_MS = 15_000;

/**
 * Start a periodic timer that refreshes the queue gauges so depth and
 * oldest-entry age stay current even when the queue is idle.
 * Returns a cleanup function that stops the timer.
 */
export function startQueueMetricsTask(
  intervalMs = DEFAULT_QUEUE_METRICS_INTERVAL_MS,
): () => void {
  const timer = setInterval(() => {
    void refreshQueueMetrics();
  }, intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  return () => clearInterval(timer);
}

export type QueueStoreType = "memory" | "sqlite";

/**
 * Decide which queue store implementation to use for a given QUEUE_STORE
 * value and NODE_ENV, without touching disk. Exported for unit testing.
 *
 *   'sqlite' / 'auto' / unset → sqlite (durable; the default)
 *   'mongodb'                 → sqlite (mongoose is not an installed dependency)
 *   'memory'                  → memory, EXCEPT in production, where it is
 *                                auto-corrected to sqlite so DLQ entries
 *                                cannot silently be lost on restart.
 */
export function resolveQueueStoreType(
  rawQueueStore: string | undefined,
  nodeEnv: string | undefined,
): QueueStoreType {
  const requested = (rawQueueStore || "auto").toLowerCase();

  if (requested === "memory" && nodeEnv !== "production") {
    return "memory";
  }

  return "sqlite";
}

/**
 * Initialise the queue store based on the QUEUE_STORE environment variable.
 * Must be called once on application startup before any other queue function.
 *
 * See resolveQueueStoreType() for how QUEUE_STORE is resolved. In-memory
 * mode is never durable across restarts, so it always logs a warning, and
 * NODE_ENV=production silently requesting it is auto-corrected to SQLite
 * (see docs/oracle.md#queue-store-persistence).
 */
// Maintenance gate for live restores (#108); see store/maintenance-gate.ts.
import { MaintainableQueueStore } from "./store/maintenance-gate.js";

/**
 * The active queue store's maintenance gate, or null before initializeQueue().
 * Used by the live-restore procedure (store/live-restore.ts) to hold queue
 * access while the database file is replaced.
 */
export function getMaintainableQueueStore(): MaintainableQueueStore | null {
  return queueStore instanceof MaintainableQueueStore ? queueStore : null;
}

export async function initializeQueue(): Promise<void> {
  const rawQueueStore = process.env.QUEUE_STORE;
  const nodeEnv = process.env.NODE_ENV;
  const requested = (rawQueueStore || "auto").toLowerCase();
  const resolved = resolveQueueStoreType(rawQueueStore, nodeEnv);

  if (requested === "mongodb") {
    logger.warn(
      { requested },
      "oracle_dlq: QUEUE_STORE=mongodb requested but the mongoose dependency is not installed; falling back to sqlite",
    );
  }

  if (requested === "memory" && resolved === "sqlite") {
    logger.warn(
      { requested, nodeEnv },
      "oracle_dlq: QUEUE_STORE=memory is not safe in production (DLQ entries are lost on restart); auto-falling back to sqlite. See docs/oracle.md#queue-store-persistence.",
    );
  }

  // Wrapped so a live restore can quiesce every queue read/write (#108).
  queueStore = new MaintainableQueueStore(
    resolved === "memory" ? new InMemoryQueueStore() : new SQLiteQueueStore(),
  );

  await queueStore.initialize();
  logger.info("Queue store initialized");
}

function getQueueStore(): PersistentQueueStore {
  if (!queueStore) {
    throw new Error(
      "Queue store not initialized. Call initializeQueue() first.",
    );
  }
  return queueStore;
}

export async function writeToDlq(
  payload: unknown,
  failureReason: string,
): Promise<DlqEntry> {
  const entry: DlqEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    payload,
    failureReason,
    attempts: 0,
    createdAt: Date.now(),
    lastAttemptAt: null,
    priority,
  };

  await getQueueStore().add(entry);
  logger.warn({ dlqId: entry.id, failureReason }, "oracle_dlq: entry written");
  await emitDlqDepth();
  return entry;
}

export async function listDlqEntries(): Promise<DlqEntry[]> {
  return getQueueStore().getAll();
}

export async function removeDlqEntry(id: string): Promise<void> {
  await getQueueStore().remove(id);
  recordQueueProcessed();
  await emitDlqDepth();
}

export async function updateDlqEntry(
  id: string,
  updates: Partial<DlqEntry>,
): Promise<void> {
  await getQueueStore().update(id, updates);
}

async function emitDlqDepth(): Promise<void> {
  const depth = await getQueueStore().count();
  logger.info({ metric: "oracle_dlq_depth", value: depth }, "oracle_dlq_depth");
}

export type RetryHandler = (entry: DlqEntry) => Promise<void>;

export function startRetryWorker(
  handler: RetryHandler,
  intervalMs = 60_000,
): () => void {
  const breaker = getCircuitBreaker();
  const originalOnStateChange = breaker["config"].onStateChange;
  breaker["config"].onStateChange = (from: CircuitState, to: CircuitState) => {
    if (from !== to) {
      logger.warn(
        { from, to, ...breaker.getStatus() },
        "circuit_breaker: state changed",
      );
    }
    originalOnStateChange?.(from, to);
  };

  const interval = setInterval(async () => {
    try {
      const entries = await listDlqEntries();
      if (entries.length === 0) return;

      if (!breaker.allowRequest()) {
        logger.warn(
          {
            remaining: breaker.getRemainingCooldown(),
            state: breaker.getState(),
            count: entries.length,
          },
          "circuit_breaker: job processing paused",
        );
        return;
      }

      logger.info(
        { count: entries.length, state: breaker.getState() },
        "oracle_dlq: retry worker running",
      );

      for (const entry of entries) {
        entry.attempts += 1;
        entry.lastAttemptAt = Date.now();

        try {
          await handler(entry);
          await removeDlqEntry(entry.id);
          breaker.recordSuccess();
          logger.info({ dlqId: entry.id }, "oracle_dlq: entry resolved");
        } catch (error) {
          await updateDlqEntry(entry.id, {
            attempts: entry.attempts,
            lastAttemptAt: entry.lastAttemptAt,
          });

          const isRpcError =
            String(error).includes("RPC") || String(error).includes("Network");
          const circuitOpened = isRpcError && breaker.recordFailure();

          logger.warn(
            {
              dlqId: entry.id,
              attempt: entry.attempts,
              isRpcError,
              error: String(error).slice(0, 100),
            },
            "oracle_dlq: retry failed",
          );

          if (circuitOpened) {
            logger.error(
              {
                failureCount: breaker.getFailureCount(),
                cooldown: breaker.getRemainingCooldown(),
              },
              "circuit_breaker: RPC circuit opened, pausing job processing",
            );
            break;
          }
        }
      }

      logger.info(
        {
          batchSize: batch.length,
          resolved: result.resolved.length,
          failed: result.failed.length,
          rolledBack: result.rolledBack,
        },
        "oracle_dlq: batch processed",
      );

      await emitDlqDepth();
    } catch (error) {
      logger.error({ error }, "oracle_dlq: retry worker error");
    }
  }, intervalMs);
  retryInterval = interval;

  return () => {
    clearInterval(interval);
    if (retryInterval === interval) retryInterval = null;
  };
}

export async function closeQueue(): Promise<void> {
  if (queueStore) {
    await queueStore.close();
    queueStore = null;
  }
}

const DEFAULT_DLQ_TTL_DAYS = 7;
const DEFAULT_DLQ_EVICTION_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24h

/**
 * Parse the DLQ_TTL_DAYS environment variable, falling back to the default
 * (7 days) when unset or invalid (non-numeric, zero, or negative).
 */
export function parseDlqTtlDays(rawValue: string | undefined): number {
  if (rawValue === undefined || rawValue.trim() === "") {
    return DEFAULT_DLQ_TTL_DAYS;
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    logger.warn(
      { rawValue },
      "oracle_dlq: invalid DLQ_TTL_DAYS, falling back to default of 7 days",
    );
    return DEFAULT_DLQ_TTL_DAYS;
  }

  return parsed;
}

/**
 * Delete DLQ entries older than the configured TTL (DLQ_TTL_DAYS, default 7
 * days). Logs the number of entries deleted. Returns that count.
 */
export async function evictExpiredDlqEntries(
  ttlDays: number = parseDlqTtlDays(process.env.DLQ_TTL_DAYS),
): Promise<number> {
  const cutoff = Date.now() - ttlDays * 24 * 60 * 60 * 1000;

  try {
    const deleted = await getQueueStore().deleteExpired(cutoff);

    logger.info(
      { deleted, ttlDays },
      "oracle_dlq: TTL eviction run complete",
    );

    await emitDlqDepth();
    return deleted;
  } catch (err) {
    logger.error(
      { err: String(err), ttlDays },
      "oracle_dlq: TTL eviction run failed",
    );
    throw err;
  }
}

/**
 * Start the periodic DLQ TTL eviction task. Call once on startup.
 * Returns a cleanup function that stops the task.
 */
export function startDlqEvictionTask(
  intervalMs = DEFAULT_DLQ_EVICTION_INTERVAL_MS,
): () => void {
  const timer = setInterval(() => {
    evictExpiredDlqEntries().catch((err) => {
      logger.error({ err: String(err) }, "oracle_dlq: TTL eviction run failed");
    });
  }, intervalMs);

  return () => clearInterval(timer);
}
