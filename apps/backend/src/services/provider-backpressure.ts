/**
 * Provider backpressure (#2521).
 *
 * The fetchers already absorb a few 429s per call (Lichess honours Retry-After,
 * Chess.com retries with a short backoff). When a provider keeps rate-limiting
 * past that, the poller used to hit it again on every cycle for every queued
 * game. That keeps the provider angry and can stretch the ban.
 *
 * This module tracks consecutive rate limits per provider and opens an
 * exponential backoff window:
 *
 *   delay = min(PROVIDER_BACKOFF_MAX_MS, PROVIDER_BACKOFF_BASE_MS * 2^(n-1)) ± jitter
 *
 * While the window is open the poller skips calls to that provider and reports
 * the job as `in_progress`. The job stays queued and is retried after the
 * window, so no game result is dropped. Any successful call resets the
 * provider.
 *
 * Once a provider has been rate-limited PROVIDER_BACKOFF_MAX_RETRIES times in
 * a row, the delay stays at its cap and an error is logged on every further
 * rate limit, so operators can alert on it. Jobs are still kept rather than
 * failed.
 *
 * Environment:
 *   PROVIDER_BACKOFF_BASE_MS     first backoff window (default 5000)
 *   PROVIDER_BACKOFF_MAX_MS      cap for a single window (default 300000 = 5 min)
 *   PROVIDER_BACKOFF_MAX_RETRIES consecutive rate limits before alerting (default 8)
 *   PROVIDER_BACKOFF_JITTER      jitter ratio 0..1 (default 0.2)
 */

import logger from '../logger.js';

export interface BackoffConfig {
  baseMs: number;
  maxMs: number;
  maxRetries: number;
  jitter: number;
}

interface ProviderState {
  consecutive: number;
  blockedUntil: number;
}

function num(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

export function readBackoffConfig(env: NodeJS.ProcessEnv = process.env): BackoffConfig {
  const baseMs = num(env.PROVIDER_BACKOFF_BASE_MS, 5_000, 1, 3_600_000);
  return {
    baseMs,
    maxMs: Math.max(baseMs, num(env.PROVIDER_BACKOFF_MAX_MS, 300_000, 1, 86_400_000)),
    maxRetries: Math.floor(num(env.PROVIDER_BACKOFF_MAX_RETRIES, 8, 1, 1_000)),
    jitter: num(env.PROVIDER_BACKOFF_JITTER, 0.2, 0, 1),
  };
}

/** Delay for the n-th consecutive rate limit (n >= 1), before jitter. */
export function backoffDelayMs(n: number, cfg: BackoffConfig): number {
  const exp = cfg.baseMs * 2 ** Math.max(0, Math.min(n - 1, 30));
  return Math.min(cfg.maxMs, exp);
}

export class ProviderBackpressure {
  private readonly state = new Map<string, ProviderState>();

  constructor(
    private readonly config: () => BackoffConfig = () => readBackoffConfig(),
    private readonly now: () => number = Date.now,
    private readonly random: () => number = Math.random,
  ) {}

  /** Milliseconds until `provider` may be called again (0 when not backed off). */
  remainingMs(provider: string): number {
    const s = this.state.get(provider);
    if (!s) return 0;
    return Math.max(0, s.blockedUntil - this.now());
  }

  /**
   * Record a rate limit from `provider`. `retryAfterMs`, when the provider sent
   * one, is a lower bound for the window. Returns the window in ms.
   */
  recordRateLimit(provider: string, retryAfterMs?: number): number {
    const cfg = this.config();
    const s = this.state.get(provider) ?? { consecutive: 0, blockedUntil: 0 };
    s.consecutive += 1;

    let delay = backoffDelayMs(s.consecutive, cfg);
    if (cfg.jitter > 0) {
      delay = Math.round(delay * (1 - cfg.jitter + 2 * cfg.jitter * this.random()));
    }
    if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs > delay) {
      delay = Math.min(retryAfterMs, cfg.maxMs);
    }
    s.blockedUntil = this.now() + delay;
    this.state.set(provider, s);

    const fields = { provider, consecutive_rate_limits: s.consecutive, backoff_ms: delay };
    if (s.consecutive >= cfg.maxRetries) {
      logger.error(fields, 'provider_rate_limit_backoff_exhausted');
    } else {
      logger.warn(fields, 'provider_rate_limit_backoff');
    }
    return delay;
  }

  /** A successful call clears the provider's backoff. */
  recordSuccess(provider: string): void {
    const s = this.state.get(provider);
    if (!s) return;
    if (s.consecutive > 0) {
      logger.info({ provider, after_rate_limits: s.consecutive }, 'provider_rate_limit_recovered');
    }
    this.state.delete(provider);
  }

  /** Snapshot for health/metrics endpoints. */
  snapshot(): Record<string, { consecutiveRateLimits: number; remainingMs: number }> {
    const out: Record<string, { consecutiveRateLimits: number; remainingMs: number }> = {};
    for (const [provider, s] of this.state) {
      out[provider] = { consecutiveRateLimits: s.consecutive, remainingMs: this.remainingMs(provider) };
    }
    return out;
  }

  reset(): void {
    this.state.clear();
  }
}

/** Process-wide instance shared by the pollers. */
export const providerBackpressure = new ProviderBackpressure();
