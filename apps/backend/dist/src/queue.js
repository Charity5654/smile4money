/**
 * Dead-letter queue (DLQ) for failed oracle submissions.
 *
 * Failed submissions are stored via a pluggable persistent store (in-memory by
 * default; swap to SQLite or MongoDB via the QUEUE_STORE env var). A retry
 * worker periodically attempts to reprocess each entry and emits
 * `oracle_dlq_depth` for monitoring.
 *
 * Circuit breaker pattern protects against cascading RPC failures:
 * - After N consecutive failures, job processing is paused
 * - Backoff cooldown prevents hammering a degraded endpoint
 * - Automatic recovery testing after cooldown expires
 */
import { getCircuitBreaker } from './services/circuit-breaker.js';
import { InMemoryQueueStore } from './store/in-memory-queue-store.js';
// Simple structured logger (avoids circular dependency on logger.ts)
const logger = {
    info: (context, message) => console.log(JSON.stringify({ level: 'info', message, ...context })),
    warn: (context, message) => console.warn(JSON.stringify({ level: 'warn', message, ...context })),
    error: (context, message) => console.error(JSON.stringify({ level: 'error', message, ...context })),
};
let queueStore = null;
/**
 * Initialise the queue store based on the QUEUE_STORE environment variable.
 * Must be called once on application startup before any other queue function.
 *
 * QUEUE_STORE values:
 *   memory | auto (default) → InMemoryQueueStore
 */
export async function initializeQueue() {
    const storeType = process.env.QUEUE_STORE || 'auto';
    if (storeType === 'memory' || storeType === 'auto') {
        queueStore = new InMemoryQueueStore();
    }
    else {
        // Future: resolve SQLite / MongoDB stores here
        queueStore = new InMemoryQueueStore();
    }
    await queueStore.initialize();
    logger.info({}, 'oracle_dlq: queue store initialized');
}
/**
 * Return the active queue store.
 * @throws if initializeQueue() has not been called yet.
 */
function getQueueStore() {
    if (!queueStore) {
        throw new Error('Queue store not initialized. Call initializeQueue() first.');
    }
    return queueStore;
}
/** Write a failed submission to the DLQ. */
export async function writeToDlq(payload, failureReason) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const entry = {
        id,
        payload,
        failureReason,
        attempts: 0,
        createdAt: Date.now(),
        lastAttemptAt: null,
    };
    await getQueueStore().add(entry);
    logger.warn({ dlqId: id, failureReason }, 'oracle_dlq: entry written');
    await emitDlqDepth();
    return entry;
}
/** Return all pending DLQ entries (shallow copy). */
export async function listDlqEntries() {
    return await getQueueStore().getAll();
}
/** Remove a successfully processed entry. */
export async function removeDlqEntry(id) {
    await getQueueStore().remove(id);
    await emitDlqDepth();
}
/** Update an entry's retry state. */
export async function updateDlqEntry(id, updates) {
    await getQueueStore().update(id, updates);
}
/**
 * Back up the DLQ store to the given destination path.
 * Delegates to the active store; stores that do not support backups
 * (e.g. the in-memory store) throw an error.
 */
export async function backupDlq(destinationPath) {
    const store = getQueueStore();
    if (typeof store.backup !== 'function') {
        throw new Error('Active queue store does not support backups');
    }
    await store.backup(destinationPath);
    logger.info({ destinationPath }, 'oracle_dlq: backup completed');
}
/** Emit the oracle_dlq_depth metric. */
async function emitDlqDepth() {
    const depth = await getQueueStore().count();
    logger.info({ metric: 'oracle_dlq_depth', value: depth }, 'oracle_dlq_depth');
}
/**
 * Start the DLQ retry worker. Call once on startup.
 * Returns a cleanup function that stops the worker.
 *
 * Implements a circuit breaker to prevent cascading failures:
 * - Circuit opens after N consecutive RPC failures
 * - Job processing pauses during cooldown
 * - Exponential backoff for recovery attempts
 */
export function startRetryWorker(handler, intervalMs = 60000) {
    const breaker = getCircuitBreaker();
    // Wrap the circuit breaker's state-change callback so we can log transitions
    const originalOnStateChange = breaker['config'].onStateChange;
    breaker['config'].onStateChange = (from, to) => {
        if (from !== to) {
            logger.warn({ from, to, ...breaker.getStatus() }, 'circuit_breaker: state changed');
        }
        originalOnStateChange?.(from, to);
    };
    const timer = setInterval(async () => {
        try {
            const entries = await listDlqEntries();
            if (entries.length === 0)
                return;
            // Respect circuit breaker state
            if (!breaker.allowRequest()) {
                const remaining = breaker.getRemainingCooldown();
                logger.warn({ remaining, state: breaker.getState(), count: entries.length }, 'circuit_breaker: job processing paused');
                return;
            }
            logger.info({ count: entries.length, state: breaker.getState() }, 'oracle_dlq: retry worker running');
            for (const entry of entries) {
                // Record the attempt before calling the handler
                entry.attempts += 1;
                entry.lastAttemptAt = Date.now();
                await updateDlqEntry(entry.id, {
                    attempts: entry.attempts,
                    lastAttemptAt: entry.lastAttemptAt,
                });
                try {
                    await handler(entry);
                    await removeDlqEntry(entry.id);
                    breaker.recordSuccess();
                    logger.info({ dlqId: entry.id }, 'oracle_dlq: entry resolved');
                }
                catch (err) {
                    const isRpcError = String(err).includes('RPC') || String(err).includes('Network');
                    if (isRpcError) {
                        const circuitOpened = breaker.recordFailure();
                        if (circuitOpened) {
                            logger.error({
                                dlqId: entry.id,
                                attempt: entry.attempts,
                                failureCount: breaker.getFailureCount(),
                                cooldown: breaker.getRemainingCooldown(),
                            }, 'circuit_breaker: RPC circuit opened, pausing job processing');
                            // Stop processing remaining entries this cycle
                            break;
                        }
                    }
                    logger.warn({
                        dlqId: entry.id,
                        attempt: entry.attempts,
                        isRpcError,
                        err: String(err).substring(0, 100),
                    }, 'oracle_dlq: retry failed');
                }
                await emitDlqDepth();
            }
        }
        catch (err) {
            logger.error({ err: String(err) }, 'oracle_dlq: retry worker error');
        }
    }, intervalMs);
    return () => {
        clearInterval(timer);
    };
}
/**
 * Shut down the queue store cleanly on application exit.
 */
export async function closeQueue() {
    if (queueStore) {
        await queueStore.close();
        queueStore = null;
    }
}
