/** #2533: limit/offset pagination for match history. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const calls: { filter?: unknown; skip?: number; limit?: number } = {};
let rows: Array<Record<string, unknown>> = [];

vi.mock('../../src/models/Match', () => {
  const chain = (filter: unknown) => {
    calls.filter = filter;
    const q = {
      sort: () => q,
      skip: (n: number) => ((calls.skip = n), q),
      limit: (n: number) => ((calls.limit = n), q),
      lean: () => q,
      exec: async () => rows.slice(calls.skip ?? 0, (calls.skip ?? 0) + (calls.limit ?? rows.length)),
    };
    return q;
  };
  return {
    Match: {
      find: vi.fn(chain),
      countDocuments: vi.fn(() => ({ exec: async () => rows.length })),
    },
  };
});

import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  listMatchesPage,
  listPlayerMatchesPage,
  parsePagination,
} from '../../src/routes/match-pagination.js';

const ME = 'GME';
function app() {
  const a = express();
  a.use((req, _res, next) => {
    (req as unknown as { playerAddress: string }).playerAddress = ME;
    next();
  });
  a.get('/api/matches', listMatchesPage);
  a.get('/api/matches/player/:playerId', listPlayerMatchesPage);
  return a;
}

describe('parsePagination', () => {
  it('defaults to the first 50', () => {
    expect(parsePagination({})).toEqual({ limit: DEFAULT_PAGE_LIMIT, offset: 0 });
  });
  it('accepts limit/offset, maxResults and page', () => {
    expect(parsePagination({ limit: '10', offset: '20' })).toEqual({ limit: 10, offset: 20 });
    expect(parsePagination({ maxResults: '5' })).toEqual({ limit: 5, offset: 0 });
    expect(parsePagination({ limit: '10', page: '3' })).toEqual({ limit: 10, offset: 20 });
  });
  it('rejects bad values', () => {
    for (const q of [
      { limit: '0' },
      { limit: String(MAX_PAGE_LIMIT + 1) },
      { limit: '-1' },
      { offset: '1.5' },
      { offset: 'x' },
      { page: '0' },
      { offset: '0', page: '1' },
    ]) {
      expect(() => parsePagination(q)).toThrow();
    }
  });
});

describe('GET /api/matches pagination (#2533)', () => {
  beforeEach(() => {
    rows = Array.from({ length: 120 }, (_, i) => ({ matchId: i, player1: ME, player2: 'GOPP' }));
    calls.skip = calls.limit = undefined;
  });

  it('returns 50 by default with total and next link', async () => {
    const res = await request(app()).get('/api/matches?status=Pending');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(50);
    expect(res.headers['x-total-count']).toBe('120');
    expect(res.headers['x-limit']).toBe('50');
    expect(res.headers['x-offset']).toBe('0');
    expect(res.headers.link).toContain('rel="next"');
    expect(res.headers.link).toContain('status=Pending');
    expect(res.headers.link).toContain('offset=50');
    expect(res.headers.link).not.toContain('rel="prev"');
  });

  it('serves the requested page with prev and no next at the end', async () => {
    const res = await request(app()).get('/api/matches?limit=50&offset=100');
    expect(res.body).toHaveLength(20);
    expect(calls).toMatchObject({ skip: 100, limit: 50 });
    expect(res.headers.link).toContain('rel="prev"');
    expect(res.headers.link).not.toContain('rel="next"');
  });

  it('returns 400 for an invalid limit', async () => {
    const res = await request(app()).get('/api/matches?limit=100000');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/at most/);
  });

  it('filters by opponent on /player/:playerId', async () => {
    const res = await request(app()).get('/api/matches/player/GOPP?limit=5');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(5);
    expect(JSON.stringify(calls.filter)).toContain('GOPP');
  });
});
