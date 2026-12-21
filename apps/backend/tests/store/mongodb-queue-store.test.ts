import { afterEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoDBQueueStore } from '../../src/store/mongodb-queue-store.js';

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.MONGODB_URL;
});

describe('MongoDBQueueStore', () => {
  it('configures a bounded connection pool', async () => {
    const connect = vi
      .spyOn(mongoose, 'connect')
      .mockResolvedValue(mongoose);
    vi.spyOn(mongoose, 'disconnect').mockResolvedValue(mongoose);
    const store = new MongoDBQueueStore();

    await store.initialize();

    expect(connect).toHaveBeenCalledWith(
      'mongodb://localhost:27017/smile4money',
      { maxPoolSize: 20 },
    );
    await store.close();
  });
});
