import { afterEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import logger from '../src/logger.js';
import {
  getMongoSlowQueryThresholdMs,
  logSlowMongoQuery,
  profileMongoQueries,
} from '../src/services/mongo-query-profiler.js';

describe('MongoDB slow-query profiling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MONGODB_SLOW_QUERY_MS;
  });

  it('uses the configured positive integer threshold or defaults to 100ms', () => {
    expect(getMongoSlowQueryThresholdMs({ MONGODB_SLOW_QUERY_MS: '250' })).toBe(
      250,
    );
    expect(getMongoSlowQueryThresholdMs({ MONGODB_SLOW_QUERY_MS: '0' })).toBe(
      100,
    );
    expect(getMongoSlowQueryThresholdMs({})).toBe(100);
  });

  it('logs only queries exceeding the threshold with safe identifying fields', () => {
    const warn = vi.spyOn(logger, 'warn');
    vi.spyOn(console, 'log').mockImplementation(() => {});

    logSlowMongoQuery('matches', 'find', 100, 100);
    expect(warn).not.toHaveBeenCalled();

    logSlowMongoQuery('matches', 'find', 125.126, 100);
    expect(warn).toHaveBeenCalledWith(
      {
        mongo_collection: 'matches',
        mongo_operation: 'find',
        query_duration_ms: 125.13,
        slow_query_threshold_ms: 100,
      },
      'db_slow_query',
    );
  });

  it('measures execution time through Mongoose query middleware', async () => {
    process.env.MONGODB_SLOW_QUERY_MS = '1';
    const warn = vi.spyOn(logger, 'warn');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const schema = new mongoose.Schema({});
    profileMongoQueries(schema, 'matches');
    const query = { op: 'find' };

    await new Promise<void>((resolve, reject) => {
      schema.s.hooks.execPre('find', query, [], (error) =>
        error ? reject(error) : resolve(),
      );
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise<void>((resolve, reject) => {
      schema.s.hooks.execPost('find', query, [], {}, (error) =>
        error ? reject(error) : resolve(),
      );
    });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        mongo_collection: 'matches',
        mongo_operation: 'find',
        slow_query_threshold_ms: 1,
      }),
      'db_slow_query',
    );
  });
});
