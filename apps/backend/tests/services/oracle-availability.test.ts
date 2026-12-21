/** #2527 oracle submit circuit breaker and #2523 /health + /metrics/oracle. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../../src/logger.js', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../src/services/health-service.js', () => ({
  runHealthCheck: vi.fn(async () => ({
    ok: true,
    payload: { status: 'ok', ready: true, uptime: 1, version: 't', dependencies: {} },
  })),
}));

import {
  OracleCircuitOpenError,
  getOracleSubmitBreaker,
  oracleSubmitBreakerConfigFromEnv,
  oracleSubmitStatus,
  resetOracleSubmitBreaker,
  withOracleSubmitBreaker,
} from '../../src/services/oracle-submit-breaker.js';
import { createMetricsRouter } from '../../src/routes/metrics.js';
import healthRouter from '../../src/routes/health.js';

const fail = () => Promise.reject(new Error('rpc timeout'));
const ok = () => Promise.resolve();
class OracleContractError extends Error {
  name = 'OracleContractError';
}

async function failTimes(n: number) {
  const guarded = withOracleSubmitBreaker(fail);
  for (let i = 0; i < n; i++) await expect(guarded()).rejects.toThrow('rpc timeout');
}

describe('oracle submit circuit breaker (#2527)', () => {
  beforeEach(() => {
    resetOracleSubmitBreaker();
    getOracleSubmitBreaker({ failureThreshold: 3, cooldownMs: 1_000, maxCooldownMs: 4_000 });
  });

  it('opens after the failure threshold and then fails fast without calling the handler', async () => {
    await failTimes(3);
    const handler = vi.fn(ok);
    const guarded = withOracleSubmitBreaker(handler);
    await expect(guarded()).rejects.toBeInstanceOf(OracleCircuitOpenError);
    expect(handler).not.toHaveBeenCalled();
    expect(oracleSubmitStatus()).toMatchObject({
      available: false,
      circuit: 'OPEN',
      failures: 3,
      rejectedWhileOpen: 1,
      lastError: 'rpc timeout',
    });
  });

  it('lets one probe through after the cooldown and closes on success', async () => {
    vi.useFakeTimers();
    try {
      await failTimes(3);
      vi.advanceTimersByTime(1_001);
      await withOracleSubmitBreaker(ok)();
      expect(oracleSubmitStatus()).toMatchObject({ available: true, circuit: 'CLOSED' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not count contract rejections as outages', async () => {
    const guarded = withOracleSubmitBreaker(() => Promise.reject(new OracleContractError('replay')));
    for (let i = 0; i < 5; i++) await expect(guarded()).rejects.toThrow('replay');
    expect(oracleSubmitStatus()).toMatchObject({ circuit: 'CLOSED', failures: 0, successes: 5 });
  });

  it('a success resets the consecutive failure count', async () => {
    await failTimes(2);
    await withOracleSubmitBreaker(ok)();
    await failTimes(2);
    expect(oracleSubmitStatus().circuit).toBe('CLOSED');
  });

  it('reads thresholds from the environment and rejects bad values', () => {
    expect(
      oracleSubmitBreakerConfigFromEnv({
        ORACLE_SUBMIT_CB_FAILURE_THRESHOLD: '7',
        ORACLE_SUBMIT_CB_COOLDOWN_MS: '5000',
        ORACLE_SUBMIT_CB_MAX_COOLDOWN_MS: '1000',
      }),
    ).toMatchObject({ failureThreshold: 7, cooldownMs: 5000, maxCooldownMs: 5000 });
    expect(() => oracleSubmitBreakerConfigFromEnv({ ORACLE_SUBMIT_CB_FAILURE_THRESHOLD: '0' })).toThrow(
      /positive integer/,
    );
  });
});

describe('oracle availability endpoints (#2523)', () => {
  const app = express().use('/metrics', createMetricsRouter(async () => [], undefined, async () => []));
  beforeEach(() => {
    resetOracleSubmitBreaker();
    getOracleSubmitBreaker({ failureThreshold: 2, cooldownMs: 60_000 });
  });

  const health = express().use('/health', healthRouter);

  it('GET /health includes the oracle status and is 200 while available', async () => {
    const res = await request(health).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', oracle: { available: true, circuit: 'CLOSED' } });
  });

  it('GET /health is 503 while the oracle submit circuit is open', async () => {
    await failTimes(2);
    const res = await request(health).get('/health');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    // errorEnvelope nests the details object; accept either shape.
    const details = res.body.error.details?.details ?? res.body.error.details;
    expect(details).toMatchObject({
      status: 'degraded',
      healthError: 'oracle: submission circuit open',
      oracle: { available: false, circuit: 'OPEN' },
    });
  });

  it('GET /metrics/oracle exposes Prometheus series', async () => {
    await failTimes(2);
    const res = await request(app).get('/metrics/oracle');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('smile4money_oracle_up 0');
    expect(res.text).toContain('smile4money_oracle_submit_circuit_state 2');
    expect(res.text).toContain('smile4money_oracle_submissions_total{outcome="failure"} 2');
  });
});
