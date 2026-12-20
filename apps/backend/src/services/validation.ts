export interface MatchInput {
  player2: string;
  stakeAmount: number;
  token: string;
  gameId: string;
  platform: string;
  custodial?: boolean;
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

/**
 * Pre-approved custodial wallet addresses (e.g. Ledger custody services).
 * Configured via CUSTODIAL_WALLET_ALLOWLIST as a comma-separated list of addresses.
 */
export function getCustodialWalletAllowlist(): string[] {
  const raw = process.env.CUSTODIAL_WALLET_ALLOWLIST ?? '';
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function isCustodialWallet(address: string): boolean {
  if (typeof address !== 'string' || !address.trim()) return false;
  const normalized = address.trim();
  return getCustodialWalletAllowlist().some(
    (allowed) => allowed.toLowerCase() === normalized.toLowerCase(),
  );
}

export function validateMatchInput(input: unknown, address: string): ValidationResult {
  const body = (input ?? {}) as Record<string, unknown>;
  const errors: ValidationIssue[] = [];
  const { player2, stakeAmount, token, gameId, platform, custodial } = body;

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

  // Custodial wallets are pre-approved addresses that participate without a
  // private-key signature. They must be present in the configured allowlist.
  let isCustodial = false;
  if (custodial !== undefined && typeof custodial !== 'boolean') {
    errors.push({ field: 'custodial', message: 'custodial must be a boolean' });
  } else if (custodial === true) {
    if (typeof address !== 'string' || !isCustodialWallet(address)) {
      errors.push({
        field: 'custodial',
        message: 'custodial wallet address is not in the pre-approved allowlist',
      });
    } else {
      isCustodial = true;
    }
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    value: {
      player2: player2 as string,
      stakeAmount: stakeAmount as number,
      token: token as string,
      gameId: gameId as string,
      platform: (platform as string).toLowerCase(),
      ...(isCustodial ? { custodial: true } : {}),
    },
  };
}
