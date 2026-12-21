import { describe, it, expect, vi } from 'vitest';
vi.mock('../../src/logger.js', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import logger from '../../src/logger.js';
import {
  ProviderBackpressure,
  backoffDelayMs,
  readBackoffConfig,
} from '../../src/services/provider-backpressure.js';

const cfg = { baseMs: 1_000, maxMs: 8_000, maxRetries: 3, jitter: 0 };

describe('provider backpressure (#2521)', () => {
  it('grows exponentially and caps', () => {
    expect([1, 2, 3, 4, 5].map((n) => backoffDelayMs(n, cfg))).toEqual([1_000, 2_000, 4_000, 8_000, 8_000]);
  });

  it('blocks a provider until the window passes, then a success resets it', () => {
    let now = 0;
    const bp = new ProviderBackpressure(() => cfg, () => now);
    expect(bp.remainingMs('lichess')).toBe(0);
    expect(bp.recordRateLimit('lichess')).toBe(1_000);
    expect(bp.remainingMs('lichess')).toBe(1_000);
    expect(bp.remainingMs('chessdotcom')).toBe(0); // per provider
    now = 1_000;
    expect(bp.remainingMs('lichess')).toBe(0);
    expect(bp.recordRateLimit('lichess')).toBe(2_000); // consecutive -> doubles
    bp.recordSuccess('lichess');
    expect(bp.remainingMs('lichess')).toBe(0);
    expect(bp.recordRateLimit('lichess')).toBe(1_000); // back to base
  });

  it('honours a longer Retry-After, bounded by the cap', () => {
    const bp = new ProviderBackpressure(() => cfg, () => 0);
    expect(bp.recordRateLimit('lichess', 5_000)).toBe(5_000);
    expect(bp.recordRateLimit('chessdotcom', 60_000)).toBe(8_000);
  });

  it('logs an error once the retry limit is reached', () => {
    const bp = new ProviderBackpressure(() => cfg, () => 0);
    bp.recordRateLimit('lichess');
    bp.recordRateLimit('lichess');
    expect(logger.error).not.toHaveBeenCalled();
    bp.recordRateLimit('lichess');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'lichess', consecutive_rate_limits: 3 }),
      'provider_rate_limit_backoff_exhausted',
    );
  });

  it('reads and validates env config', () => {
    expect(readBackoffConfig({})).toEqual({ baseMs: 5_000, maxMs: 300_000, maxRetries: 8, jitter: 0.2 });
    expect(
      readBackoffConfig({ PROVIDER_BACKOFF_BASE_MS: '200', PROVIDER_BACKOFF_MAX_MS: '100', PROVIDER_BACKOFF_JITTER: '5' }),
    ).toMatchObject({ baseMs: 200, maxMs: 200, jitter: 0.2 });
  });
});
