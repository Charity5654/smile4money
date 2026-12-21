/** #2530: Elo validation and optional Elo-based filtering. */
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../../src/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../src/services/bottleneck-limiters.js', () => ({
  getLichessLimiterSingleton: () => ({ schedule: (fn: () => unknown) => fn() }),
}));

import logger from '../../src/logger.js';
import {
  assessElo,
  assessLichessPairing,
  eloPolicyFromEnv,
  validateElo,
} from '../../src/services/elo-matchmaking.js';
import { eloCheck } from '../../src/routes/match-pagination.js';

const open = { flagGap: 400, requireRating: false };
const ratings: Record<string, number | undefined> = { alice: 1500, bob: 1550, carol: 2400 };
const deps = {
  get: async <T,>(url: string) => {
    const user = decodeURIComponent(url.split('/').pop() ?? '');
    if (!(user in ratings)) throw new Error('404');
    return { id: user, username: user, perfs: { blitz: { rating: ratings[user] } } } as T;
  },
};

describe('validateElo', () => {
  it('accepts plausible integer ratings only', () => {
    expect(validateElo(1500)).toBe(1500);
    for (const bad of [null, undefined, NaN, 1500.5, -1, 0, 99, 4001, '1500']) {
      expect(validateElo(bad)).toBeNull();
    }
  });
});

describe('assessElo', () => {
  it('allows everything by default (no filtering configured)', () => {
    expect(assessElo(800, 2600, open)).toMatchObject({ allowed: true, gap: 1800, flagged: true });
  });
  it('refuses pairings over ELO_MAX_GAP', () => {
    expect(assessElo(1500, 1801, { ...open, maxGap: 300 })).toMatchObject({
      allowed: false,
      reason: 'rating_gap_exceeded',
      gap: 301,
    });
    expect(assessElo(1500, 1800, { ...open, maxGap: 300 }).allowed).toBe(true);
  });
  it('allows unknown ratings unless a rating is required', () => {
    expect(assessElo(null, 1500, open)).toMatchObject({ allowed: true, gap: null });
    expect(assessElo(12345, 1500, { ...open, requireRating: true })).toMatchObject({
      allowed: false,
      reason: 'rating_unavailable',
      player1Elo: null,
    });
  });
  it('reads the policy from the environment', () => {
    expect(eloPolicyFromEnv({})).toEqual({ maxGap: undefined, flagGap: 400, requireRating: false });
    expect(
      eloPolicyFromEnv({ ELO_MAX_GAP: '300', ELO_FLAG_GAP: '200', ELO_REQUIRE_RATING: 'true' }),
    ).toEqual({ maxGap: 300, flagGap: 200, requireRating: true });
    expect(() => eloPolicyFromEnv({ ELO_MAX_GAP: '-5' })).toThrow();
  });
});

describe('assessLichessPairing', () => {
  it('fetches both ratings and logs flagged gaps', async () => {
    const r = await assessLichessPairing('alice', 'carol', { ...open, maxGap: 500 }, deps);
    expect(r).toMatchObject({ player1Elo: 1500, player2Elo: 2400, allowed: false, flagged: true });
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ gap: 900 }), 'elo_gap_flagged');
  });
  it('falls back to allowed when a rating cannot be fetched', async () => {
    const r = await assessLichessPairing('alice', 'nobody', open, deps);
    expect(r).toMatchObject({ player1Elo: 1500, player2Elo: null, allowed: true });
  });
});

describe('GET /api/matches/elo-check', () => {
  const app = express().get('/api/matches/elo-check', eloCheck);
  it('requires both usernames', async () => {
    const res = await request(app).get('/api/matches/elo-check?player1Username=alice');
    expect(res.status).toBe(400);
  });
  it('rejects non-lichess platforms', async () => {
    const res = await request(app).get(
      '/api/matches/elo-check?player1Username=a&player2Username=b&platform=chessdotcom',
    );
    expect(res.status).toBe(400);
  });
});
