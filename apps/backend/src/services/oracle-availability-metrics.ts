/**
 * Prometheus series for oracle availability (#2523), served at
 * `GET /metrics/oracle` (routes/metrics.ts). `GET /health` reports the same
 * status as JSON (routes/health.ts).
 */
import { CircuitState } from './circuit-breaker.js';
import { oracleSubmitStatus } from './oracle-submit-breaker.js';

const startedAt = Date.now();

const CIRCUIT_VALUE: Record<CircuitState, number> = {
  [CircuitState.CLOSED]: 0,
  [CircuitState.HALF_OPEN]: 1,
  [CircuitState.OPEN]: 2,
};

export function renderOracleMetrics(): string {
  const s = oracleSubmitStatus();
  const ts = (iso: string | null) => (iso ? Date.parse(iso) / 1000 : 0);
  return [
    '# HELP smile4money_oracle_up 1 when oracle submissions are accepted, 0 while the circuit is open.',
    '# TYPE smile4money_oracle_up gauge',
    `smile4money_oracle_up ${s.available ? 1 : 0}`,
    '# HELP smile4money_oracle_submit_circuit_state Oracle submit circuit: 0 closed, 1 half-open, 2 open.',
    '# TYPE smile4money_oracle_submit_circuit_state gauge',
    `smile4money_oracle_submit_circuit_state ${CIRCUIT_VALUE[s.circuit]}`,
    '# HELP smile4money_oracle_submit_consecutive_failures Consecutive failed oracle submissions.',
    '# TYPE smile4money_oracle_submit_consecutive_failures gauge',
    `smile4money_oracle_submit_consecutive_failures ${s.consecutiveFailures}`,
    '# HELP smile4money_oracle_submissions_total Oracle submissions by outcome since start.',
    '# TYPE smile4money_oracle_submissions_total counter',
    `smile4money_oracle_submissions_total{outcome="success"} ${s.successes}`,
    `smile4money_oracle_submissions_total{outcome="failure"} ${s.failures}`,
    `smile4money_oracle_submissions_total{outcome="circuit_open"} ${s.rejectedWhileOpen}`,
    '# HELP smile4money_oracle_last_success_timestamp_seconds Unix time of the last successful submission (0 if none).',
    '# TYPE smile4money_oracle_last_success_timestamp_seconds gauge',
    `smile4money_oracle_last_success_timestamp_seconds ${ts(s.lastSuccessAt)}`,
    '# HELP smile4money_process_uptime_seconds Seconds since the API process started.',
    '# TYPE smile4money_process_uptime_seconds gauge',
    `smile4money_process_uptime_seconds ${Math.floor((Date.now() - startedAt) / 1000)}`,
    '',
  ].join('\n');
}
