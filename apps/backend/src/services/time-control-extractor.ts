/**
 * Time Control Extractor
 *
 * Extracts the time control (speed) from chess game metadata returned by
 * Lichess and Chess.com APIs. This metadata is captured during game validation
 * and stored in the Match record for filtering, leaderboard segregation, and
 * analytics.
 */

import type { GameMetadata } from './game-eligibility.js';
import { lichessMetadata, chessDotComMetadata } from './game-eligibility.js';

export type TimeControl = 'bullet' | 'blitz' | 'rapid' | 'classical';

export interface ExtractTimeControlResult {
  timeControl?: TimeControl;
  error?: string;
}

/**
 * Normalize time control string to canonical form.
 * Handles variations in naming across different sources.
 */
export function normalizeTimeControl(raw: string | null | undefined): TimeControl | undefined {
  if (!raw || typeof raw !== 'string') return undefined;

  const normalized = raw.toLowerCase().trim();

  // Direct matches
  if (normalized === 'bullet') return 'bullet';
  if (normalized === 'blitz') return 'blitz';
  if (normalized === 'rapid') return 'rapid';
  if (normalized === 'classical' || normalized === 'classic') return 'classical';

  // Common aliases
  if (normalized === 'standard') return 'classical';
  if (normalized === 'untimed' || normalized === 'unlimited') return undefined; // Not supported

  return undefined;
}

/**
 * Extract time control from raw Lichess game data.
 *
 * Uses the `speed` field from Lichess API responses, which is already
 * normalized by the game-eligibility module.
 */
export function extractTimeControlFromLichess(
  raw: unknown,
): ExtractTimeControlResult {
  const metadata = lichessMetadata(raw);
  if (!metadata.speed) {
    return { error: 'No speed field in Lichess metadata' };
  }

  const timeControl = normalizeTimeControl(metadata.speed);
  if (!timeControl) {
    return { error: `Unsupported Lichess speed: ${metadata.speed}` };
  }

  return { timeControl };
}

/**
 * Extract time control from raw Chess.com game data.
 *
 * Uses the `time_class` field from Chess.com API responses, which is already
 * normalized by the game-eligibility module.
 */
export function extractTimeControlFromChessDotCom(
  raw: unknown,
): ExtractTimeControlResult {
  const metadata = chessDotComMetadata(raw);
  if (!metadata.speed) {
    return { error: 'No time_class field in Chess.com metadata' };
  }

  const timeControl = normalizeTimeControl(metadata.speed);
  if (!timeControl) {
    return { error: `Unsupported Chess.com time_class: ${metadata.speed}` };
  }

  return { timeControl };
}

/**
 * Extract time control from game metadata based on provider.
 */
export function extractTimeControl(
  provider: 'lichess' | 'chessdotcom',
  gameData: unknown,
): ExtractTimeControlResult {
  if (provider === 'lichess') {
    return extractTimeControlFromLichess(gameData);
  } else if (provider === 'chessdotcom') {
    return extractTimeControlFromChessDotCom(gameData);
  } else {
    return { error: `Unknown provider: ${String(provider)}` };
  }
}
