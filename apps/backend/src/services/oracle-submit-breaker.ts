/**
 * Circuit breaker for oracle result submissions (#2527).
 *
 * When the chain/RPC path keeps failing, every pending match would otherwise
 * keep submitting, piling load and latency onto an already failing service.
 * `withOracleSubmitBreaker(handler)` wraps a submission handler so that after
 * `ORACLE_SUBMIT_CB_FAILURE_THRESHOLD` consecutive failures the circuit opens
 * and calls fail fast with `OracleCircuitOpenError` (retryable: the entry stays
 * queued) until the cooldown passes. Then a single probe is let through; the
 * circuit closes again after `ORACLE_SUBMIT_CB_SUCCESS_THRESHOLD` successes.
 * The cooldown doubles on each failed probe, up to the maximum.
 *
 * A contract rejection (replay, bad timestamp, unauthorized, match already
 * completed) is a terminal answer from a working service, so it counts as a
 * success for availability and never opens the circuit.
 *
 * `oracleSubmitStatus()` feeds `/health` and `/metrics/oracle` (#2523).
 */
import { CircuitBreaker, CircuitState, type CircuitBreakerConfig } from './circuit-breaker.js';
import logger from '../logger.js';

export const ORACLE_SUBMIT_BREAKER_DEFAULTS = {
  failureThreshold: 5,
  cooldownMs: 30_000,
  maxCooldownMs: 600_000,
  successThreshold: 1,
  backoffMultiplier: 2,
} as const;

/** Error names that mean "the contract answered and refused". */
const TERMINAL_ERRORS = new Set(['OracleSubmissionError', 'OracleContractError']);

export class OracleCircuitOpenError extends Error {
  constructor(readonly retryAfterMs: number) {
    super(`Oracle submissions paused: circuit open, retry in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = 'OracleCircuitOpenError';
  }
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return n;
}

export function oracleSubmitBreakerConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Partial<CircuitBreakerConfig> {
  const d = ORACLE_SUBMIT_BREAKER_DEFAULTS;
  const cooldownMs = positiveInt(env, 'ORACLE_SUBMIT_CB_COOLDOWN_MS', d.cooldownMs);
  return {
    failureThreshold: positiveInt(env, 'ORACLE_SUBMIT_CB_FAILURE_THRESHOLD', d.failureThreshold),
    cooldownMs,
    maxCooldownMs: Math.max(cooldownMs, positiveInt(env, 'ORACLE_SUBMIT_CB_MAX_COOLDOWN_MS', d.maxCooldownMs)),
    successThreshold: positiveInt(env, 'ORACLE_SUBMIT_CB_SUCCESS_THRESHOLD', d.successThreshold),
    backoffMultiplier: d.backoffMultiplier,
  };
}

interface Stats {
  successes: number;
  failures: number;
  rejectedWhileOpen: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
}

let breaker: CircuitBreaker | null = null;
let stats: Stats = freshStats();

function freshStats(): Stats {
  return {
    successes: 0,
    failures: 0,
    rejectedWhileOpen: 0,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
  };
}

export function getOracleSubmitBreaker(config?: Partial<CircuitBreakerConfig>): CircuitBreaker {
  if (!breaker) {
    breaker = new CircuitBreaker({
      ...oracleSubmitBreakerConfigFromEnv(),
      ...config,
      onStateChange: (from, to) => {
        const log = to === CircuitState.OPEN ? logger.error : logger.warn;
        log.call(logger, { component: 'oracle_submit', from, to, last_error: stats.lastError }, 'oracle_submit_circuit_state_changed');
      },
    });
  }
  return breaker;
}

/** Test/operator helper: close the circuit and clear counters. */
export function resetOracleSubmitBreaker(): void {
  breaker = null;
  stats = freshStats();
}

export function withOracleSubmitBreaker<A extends unknown[]>(
  handler: (...args: A) => Promise<void>,
): (...args: A) => Promise<void> {
  return async (...args: A) => {
    const b = getOracleSubmitBreaker();
    if (!b.allowRequest()) {
      stats.rejectedWhileOpen += 1;
      throw new OracleCircuitOpenError(b.getRemainingCooldown());
    }
    try {
      await handler(...args);
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      if (TERMINAL_ERRORS.has(e.name)) {
        b.recordSuccess();
        stats.successes += 1;
        stats.lastSuccessAt = new Date().toISOString();
      } else {
        stats.failures += 1;
        stats.lastFailureAt = new Date().toISOString();
        stats.lastError = e.message;
        b.recordFailure();
      }
      throw err;
    }
    b.recordSuccess();
    stats.successes += 1;
    stats.lastSuccessAt = new Date().toISOString();
  };
}

export interface OracleSubmitStatus {
  available: boolean;
  circuit: CircuitState;
  consecutiveFailures: number;
  retryAfterMs: number;
  successes: number;
  failures: number;
  rejectedWhileOpen: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
}

export function oracleSubmitStatus(): OracleSubmitStatus {
  const b = getOracleSubmitBreaker();
  const s = b.getStatus();
  return {
    available: s.state !== CircuitState.OPEN,
    circuit: s.state,
    consecutiveFailures: s.failureCount,
    retryAfterMs: s.remainingCooldown,
    ...stats,
  };
}
