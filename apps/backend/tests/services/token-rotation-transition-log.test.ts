/**
 * #2529 Lichess token rotation and #2524 rejected-transition logging.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import logger from '../../src/logger.js';
import {
  currentLichessToken,
  fingerprint,
  lichessTokenStatus,
  reportLichessTokenRejected,
  resetLichessTokens,
} from '../../src/fetchers/lichess-token.js';
import {
  logRejectedTransition,
  STATE_TRANSITION_ERRORS,
} from '../../src/services/state-transition-log.js';

const saved = { a: process.env.LICHESS_API_TOKEN, b: process.env.LICHESS_API_TOKENS };

describe('Lichess token rotation (#2529)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetLichessTokens();
    process.env.LICHESS_API_TOKEN = 'primary';
    process.env.LICHESS_API_TOKENS = 'backup1, backup2,primary';
  });
  afterEach(() => {
    if (saved.a === undefined) delete process.env.LICHESS_API_TOKEN;
    else process.env.LICHESS_API_TOKEN = saved.a;
    if (saved.b === undefined) delete process.env.LICHESS_API_TOKENS;
    else process.env.LICHESS_API_TOKENS = saved.b;
  });

  it('uses the primary token first and de-duplicates the list', () => {
    expect(currentLichessToken()).toBe('primary');
    expect(lichessTokenStatus()).toMatchObject({ configured: 3, rejected: 0, exhausted: false });
  });

  it('rotates to the next token on a 401 and logs a fingerprint, not the token', () => {
    expect(reportLichessTokenRejected('primary')).toBe(true);
    expect(currentLichessToken()).toBe('backup1');
    const [fields, msg] = vi.mocked(logger.error).mock.calls[0];
    expect(msg).toBe('lichess_token_rejected_rotating');
    expect(fields).toMatchObject({ token_fingerprint: fingerprint('primary'), remaining_tokens: 2 });
    expect(JSON.stringify(fields)).not.toContain('primary');
  });

  it('logs each rejected token once', () => {
    reportLichessTokenRejected('primary');
    reportLichessTokenRejected('primary');
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('falls back to unauthenticated and reports exhaustion when all are rejected', () => {
    for (const t of ['primary', 'backup1']) reportLichessTokenRejected(t);
    expect(reportLichessTokenRejected('backup2')).toBe(false);
    expect(currentLichessToken()).toBeUndefined();
    expect(lichessTokenStatus()).toMatchObject({ exhausted: true, activeFingerprint: null });
    expect(vi.mocked(logger.error).mock.calls.at(-1)?.[1]).toBe(
      'lichess_tokens_exhausted_falling_back_to_unauthenticated',
    );
  });

  it('picks up a newly deployed token without a restart', () => {
    for (const t of ['primary', 'backup1', 'backup2']) reportLichessTokenRejected(t);
    process.env.LICHESS_API_TOKEN = 'fresh';
    expect(currentLichessToken()).toBe('fresh');
    expect(lichessTokenStatus().rejected).toBe(0);
  });

  it('is not exhausted when no token is configured', () => {
    delete process.env.LICHESS_API_TOKEN;
    delete process.env.LICHESS_API_TOKENS;
    expect(currentLichessToken()).toBeUndefined();
    expect(lichessTokenStatus().exhausted).toBe(false);
  });
});

describe('rejected state transition logging (#2524)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('logs a structured entry for a state-transition error', () => {
    expect(
      logRejectedTransition({
        operation: 'cancel_match',
        matchId: 7,
        gameId: 'g1',
        errorCodes: ['InvalidState'],
        fromState: 'Active',
        toState: 'Cancelled',
        txHash: 'abc',
      }),
    ).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      {
        event: 'match_state_transition_rejected',
        operation: 'cancel_match',
        match_id: 7,
        game_id: 'g1',
        reason: 'InvalidState',
        error_codes: ['InvalidState'],
        from_state: 'Active',
        to_state: 'Cancelled',
        tx_hash: 'abc',
      },
      'match_state_transition_rejected',
    );
  });

  it('ignores failures that are not about match state', () => {
    expect(logRejectedTransition({ operation: 'submit_result', errorCodes: ['Unauthorized'] })).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('covers the escrow state errors', () => {
    for (const c of ['InvalidState', 'AlreadyFunded', 'MatchCompleted', 'DisputeWindowExpired']) {
      expect(STATE_TRANSITION_ERRORS.has(c)).toBe(true);
    }
  });
});
