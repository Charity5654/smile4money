/**
 * Elo validation and optional Elo-based match filtering (#2530).
 *
 * Ratings come from `fetchLichessElo` (elo.ts). This module decides what to do
 * with them:
 *
 * - **Validation:** a rating must be a finite integer in
 *   [`MIN_VALID_RATING`, `MAX_VALID_RATING`]. Anything else (a corrupt
 *   payload, a placeholder) is treated as unknown, never as a real rating.
 * - **Filtering (opt-in):** with `ELO_MAX_GAP` set, a pairing whose ratings
 *   differ by more than that is refused. Unset (the default), nothing is
 *   refused, so existing behaviour is unchanged.
 * - **Unknown ratings:** an unrated or unavailable player is allowed unless
 *   `ELO_REQUIRE_RATING=true`, because a provider outage must not block match
 *   creation.
 * - **Flagging:** a gap of at least `ELO_FLAG_GAP` (default 400) is allowed
 *   but flagged and logged as `elo_gap_flagged`, so lopsided pairings (a
 *   possible sign of collusion or sandbagging) can be reviewed.
 */
import logger from '../logger.js';
import { fetchLichessElo, type EloFetcherDeps } from './elo.js';

export const MIN_VALID_RATING = 100;
export const MAX_VALID_RATING = 4000;
export const DEFAULT_FLAG_GAP = 400;

export interface EloPolicy {
  /** Refuse pairings whose gap exceeds this; undefined disables filtering. */
  maxGap?: number;
  /** Flag (but allow) pairings at or above this gap. */
  flagGap: number;
  /** Refuse pairings where either rating is unknown. */
  requireRating: boolean;
}

export interface EloAssessment {
  player1Elo: number | null;
  player2Elo: number | null;
  gap: number | null;
  allowed: boolean;
  flagged: boolean;
  reason?: 'rating_gap_exceeded' | 'rating_unavailable';
  policy: EloPolicy;
}

/** A rating if `value` is a plausible one, otherwise null. */
export function validateElo(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_VALID_RATING &&
    value <= MAX_VALID_RATING
    ? value
    : null;
}

function optionalGap(env: NodeJS.ProcessEnv, name: string): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got "${raw}"`);
  return n;
}

export function eloPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): EloPolicy {
  return {
    maxGap: optionalGap(env, 'ELO_MAX_GAP'),
    flagGap: optionalGap(env, 'ELO_FLAG_GAP') ?? DEFAULT_FLAG_GAP,
    requireRating: env.ELO_REQUIRE_RATING === 'true',
  };
}

/** Apply `policy` to two (possibly unknown) ratings. */
export function assessElo(
  rawElo1: unknown,
  rawElo2: unknown,
  policy: EloPolicy = eloPolicyFromEnv(),
): EloAssessment {
  const player1Elo = validateElo(rawElo1);
  const player2Elo = validateElo(rawElo2);
  const gap = player1Elo !== null && player2Elo !== null ? Math.abs(player1Elo - player2Elo) : null;
  const base = { player1Elo, player2Elo, gap, policy };

  if (gap === null) {
    return policy.requireRating
      ? { ...base, allowed: false, flagged: false, reason: 'rating_unavailable' }
      : { ...base, allowed: true, flagged: false };
  }
  if (policy.maxGap !== undefined && gap > policy.maxGap) {
    return { ...base, allowed: false, flagged: true, reason: 'rating_gap_exceeded' };
  }
  return { ...base, allowed: true, flagged: gap >= policy.flagGap };
}

/** Look up both players' Lichess ratings and assess the pairing. */
export async function assessLichessPairing(
  player1Username: string,
  player2Username: string,
  policy: EloPolicy = eloPolicyFromEnv(),
  deps: EloFetcherDeps = {},
): Promise<EloAssessment> {
  const [elo1, elo2] = await Promise.all([
    fetchLichessElo(player1Username, deps),
    fetchLichessElo(player2Username, deps),
  ]);
  const assessment = assessElo(elo1, elo2, policy);
  if (assessment.flagged) {
    logger.warn(
      {
        player1: player1Username,
        player2: player2Username,
        player1_elo: assessment.player1Elo,
        player2_elo: assessment.player2Elo,
        gap: assessment.gap,
        allowed: assessment.allowed,
      },
      'elo_gap_flagged',
    );
  }
  return assessment;
}
