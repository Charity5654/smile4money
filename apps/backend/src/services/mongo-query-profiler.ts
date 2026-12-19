import type { Schema } from 'mongoose';
import logger from '../logger.js';

const DEFAULT_SLOW_QUERY_MS = 100;
const PROFILED_QUERY_OPERATIONS =
  /^(find|count|update|delete|replace|distinct)/;

export function getMongoSlowQueryThresholdMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const parsed = Number(env.MONGODB_SLOW_QUERY_MS);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_SLOW_QUERY_MS;
}

export function logSlowMongoQuery(
  collection: string,
  operation: string,
  durationMs: number,
  thresholdMs = getMongoSlowQueryThresholdMs(),
): void {
  if (durationMs <= thresholdMs) return;

  logger.warn(
    {
      mongo_collection: collection,
      mongo_operation: operation,
      query_duration_ms: Math.round(durationMs * 100) / 100,
      slow_query_threshold_ms: thresholdMs,
    },
    'db_slow_query',
  );
}

export function profileMongoQueries(
  schema: Schema,
  collection: string,
): void {
  const startedAt = new WeakMap<object, { at: bigint; operation: string }>();

  schema.pre(PROFILED_QUERY_OPERATIONS, function () {
    if (!('op' in this) || typeof this.op !== 'string') return;
    startedAt.set(this, {
      at: process.hrtime.bigint(),
      operation: this.op,
    });
  });

  schema.post(PROFILED_QUERY_OPERATIONS, function () {
    const start = startedAt.get(this);
    if (start === undefined) return;

    const durationMs = Number(process.hrtime.bigint() - start.at) / 1_000_000;
    logSlowMongoQuery(collection, start.operation, durationMs);
  });
}
