/** #2529: fetchLichessResult retries with the next token after a 401. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../src/fetchers/provider-validation.js', async (orig) => ({
  ...(await orig<typeof import('../../src/fetchers/provider-validation.js')>()),
  providerGet: vi.fn(),
}));

import { providerGet } from '../../src/fetchers/provider-validation.js';
import { fetchLichessResult } from '../../src/fetchers/lichess.js';
import { resetLichessTokens } from '../../src/fetchers/lichess-token.js';

const get = vi.mocked(providerGet);
const GAME = {
  id: 'abcd1234',
  status: 'mate',
  winner: 'white',
  lastMoveAt: 1_700_000_000_000,
  players: { white: { user: { name: 'alice' } }, black: { user: { name: 'bob' } } },
};
const auth = (i: number) =>
  (get.mock.calls[i][1] as { headers: Record<string, string> }).headers.Authorization;

describe('fetchLichessResult token rotation (#2529)', () => {
  const saved = { a: process.env.LICHESS_API_TOKEN, b: process.env.LICHESS_API_TOKENS };
  beforeEach(() => {
    get.mockReset();
    resetLichessTokens();
    process.env.LICHESS_API_TOKEN = 'expired';
    process.env.LICHESS_API_TOKENS = 'fresh';
  });
  afterEach(() => {
    process.env.LICHESS_API_TOKEN = saved.a ?? '';
    process.env.LICHESS_API_TOKENS = saved.b ?? '';
  });

  it('retries with the backup token after a 401 and keeps using it', async () => {
    get
      .mockResolvedValueOnce({ status: 401, data: {}, headers: {} } as never)
      .mockResolvedValue({ status: 200, data: GAME, headers: {} } as never);
    const r = await fetchLichessResult('abcd1234');
    expect(r.result).toBe('Player1Wins');
    expect(auth(0)).toBe('Bearer expired');
    expect(auth(1)).toBe('Bearer fresh');
    await fetchLichessResult('abcd1234');
    expect(auth(2)).toBe('Bearer fresh');
  });

  it('falls back to an unauthenticated request when every token is rejected', async () => {
    get
      .mockResolvedValueOnce({ status: 401, data: {}, headers: {} } as never)
      .mockResolvedValueOnce({ status: 401, data: {}, headers: {} } as never)
      .mockResolvedValue({ status: 200, data: GAME, headers: {} } as never);
    const r = await fetchLichessResult('abcd1234');
    expect(r.result).toBe('Player1Wins');
    expect(auth(2)).toBeUndefined();
  });
});
