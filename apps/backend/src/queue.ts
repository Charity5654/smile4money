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
                dlqId: entry.id,
                attempt: entry.attempts,
                failureCount: breaker.getFailureCount(),
                cooldown: breaker.getRemainingCooldown(),
              },
              "circuit_breaker: RPC circuit opened, pausing job processing",
            );
            break;
          }
        }
      }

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
  if (retryInterval) {
    clearInterval(retryInterval);
    retryInterval = null;
  }

  if (queueStore) {
    await queueStore.close();
    queueStore = null;
  }
}
