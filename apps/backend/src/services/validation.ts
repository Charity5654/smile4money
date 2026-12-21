export interface MatchInput {
  player2: string;
  stakeAmount: number;
  token: string;
  gameId: string;
  platform: string;
  handicapType?: string;
  handicapValue?: number;
  handicapSide?: string;
  handicapDescription?: string;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: MatchInput }
  | { ok: false; errors: ValidationIssue[] };

const ALLOWED_PLATFORMS = ['lichess', 'chessdotcom', 'chess.com'];
const GAME_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const ALLOWED_HANDICAP_TYPES = ['none', 'odds', 'material'];
const ALLOWED_HANDICAP_SIDES = ['player1', 'player2', 'alternating'];
const MAX_HANDICAP_DESCRIPTION = 500;

export function validateMatchInput(input: unknown, address: string): ValidationResult {
  const body = (input ?? {}) as Record<string, unknown>;
  const errors: ValidationIssue[] = [];
  const { player2, stakeAmount, token, gameId, platform, handicapType, handicapValue, handicapSide, handicapDescription } = body;

  if (typeof player2 !== 'string' || !player2.trim()) {
    errors.push({ field: 'player2', message: 'player2 is required' });
  }
  if (typeof stakeAmount !== 'number' || !Number.isSafeInteger(stakeAmount) || stakeAmount <= 0) {
    errors.push({ field: 'stakeAmount', message: 'stakeAmount must be a positive safe integer' });
  }
  if (typeof token !== 'string' || !token.trim()) {
    errors.push({ field: 'token', message: 'token is required' });
  }
  if (typeof gameId !== 'string' || !gameId.trim()) {
    errors.push({ field: 'gameId', message: 'gameId is required' });
  } else {
    if (gameId.length > 128) {
      errors.push({ field: 'gameId', message: 'gameId is too long' });
    }
    if (!GAME_ID_PATTERN.test(gameId)) {
      errors.push({ field: 'gameId', message: 'gameId contains invalid characters' });
    }
  }
  if (typeof platform !== 'string' || !ALLOWED_PLATFORMS.includes(platform.toLowerCase())) {
    errors.push({ field: 'platform', message: 'platform must be lichess or chessdotcom' });
  }
  if (typeof player2 === 'string' && player2 === address) {
    errors.push({ field: 'player2', message: 'A player cannot create a match against themselves' });
  }

  // Handicap validation
  let normalizedHandicapType = 'none';
  if (handicapType !== undefined) {
    if (typeof handicapType !== 'string' || !ALLOWED_HANDICAP_TYPES.includes(handicapType.toLowerCase())) {
      errors.push({ field: 'handicapType', message: 'handicapType must be none, odds, or material' });
    } else {
      normalizedHandicapType = handicapType.toLowerCase();
    }
  }

  if (normalizedHandicapType !== 'none') {
    // If handicap is specified, validate related fields
    if (handicapValue !== undefined) {
      if (typeof handicapValue !== 'number' || !Number.isSafeInteger(handicapValue) || handicapValue < 0) {
        errors.push({ field: 'handicapValue', message: 'handicapValue must be a non-negative integer' });
      }
    }

    if (handicapSide !== undefined) {
      if (typeof handicapSide !== 'string' || !ALLOWED_HANDICAP_SIDES.includes(handicapSide.toLowerCase())) {
        errors.push({ field: 'handicapSide', message: 'handicapSide must be player1, player2, or alternating' });
      }
    } else {
      errors.push({ field: 'handicapSide', message: 'handicapSide is required when handicapType is specified' });
    }

    if (handicapDescription !== undefined) {
      if (typeof handicapDescription !== 'string' || handicapDescription.length > MAX_HANDICAP_DESCRIPTION) {
        errors.push({ field: 'handicapDescription', message: `handicapDescription must be a string under ${MAX_HANDICAP_DESCRIPTION} characters` });
      }
    }
  }

  if (errors.length) return { ok: false, errors };

  const result: MatchInput = {
    player2: player2 as string,
    stakeAmount: stakeAmount as number,
    token: token as string,
    gameId: gameId as string,
    platform: (platform as string).toLowerCase(),
  };

  if (normalizedHandicapType !== 'none') {
    result.handicapType = normalizedHandicapType;
    if (typeof handicapValue === 'number') {
      result.handicapValue = handicapValue;
    }
    if (typeof handicapSide === 'string') {
      result.handicapSide = handicapSide.toLowerCase();
    }
    if (typeof handicapDescription === 'string') {
      result.handicapDescription = handicapDescription;
    }
  }

  return { ok: true, value: result };
}
