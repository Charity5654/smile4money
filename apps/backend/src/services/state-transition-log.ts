/**
 * Structured logging for rejected match state transitions (#2524).
 *
 * When the escrow contract refuses a call because the match is in the wrong
 * state (e.g. `cancel_match` on an Active match without both players, a
 * second `deposit`, `submit_result` on a completed match), the transaction
 * fails and its events are rolled back, so nothing on chain records why. This
 * logs one `match_state_transition_rejected` entry with the match, the
 * attempted operation and the contract error, so support can trace a
 * user-reported failure.
 */
import logger from '../logger.js';

/** Escrow errors that mean "not allowed from the match's current state". */
export const STATE_TRANSITION_ERRORS: ReadonlySet<string> = new Set([
  'InvalidState',
  'AlreadyFunded',
  'NotFunded',
  'MatchCancelled',
  'MatchCompleted',
  'MatchAlreadyCompleted',
  'MatchTimedOut',
  'DisputeWindowActive',
  'DisputeWindowExpired',
  'ActiveMatchExists',
]);

export interface RejectedTransition {
  /** Contract function that was called, e.g. `submit_result`. */
  operation: string;
  matchId?: number;
  gameId?: string;
  /** Contract error names decoded from the failed transaction. */
  errorCodes: readonly string[];
  /** Match state the caller expected to move from/to, when known. */
  fromState?: string;
  toState?: string;
  txHash?: string;
}

/**
 * Logs `rejection` if any of its error codes is a state-transition error.
 * Returns true when an entry was written.
 */
export function logRejectedTransition(rejection: RejectedTransition): boolean {
  const reasons = rejection.errorCodes.filter((c) => STATE_TRANSITION_ERRORS.has(c));
  if (reasons.length === 0) return false;
  logger.warn(
    {
      event: 'match_state_transition_rejected',
      operation: rejection.operation,
      match_id: rejection.matchId,
      game_id: rejection.gameId,
      reason: reasons[0],
      error_codes: [...new Set(rejection.errorCodes)],
      ...(rejection.fromState ? { from_state: rejection.fromState } : {}),
      ...(rejection.toState ? { to_state: rejection.toState } : {}),
      ...(rejection.txHash ? { tx_hash: rejection.txHash } : {}),
    },
    'match_state_transition_rejected',
  );
  return true;
}
