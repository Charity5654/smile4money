/**
 * Lichess API token rotation and expiry detection (#2529).
 *
 * Tokens come from `LICHESS_API_TOKEN` (primary) and `LICHESS_API_TOKENS`
 * (comma-separated backups). When Lichess answers 401 for a token, that token
 * is marked rejected, an error is logged once with a non-reversible
 * fingerprint, and requests move to the next token. When every configured
 * token is rejected, requests go out unauthenticated (game export is public,
 * only at lower rate limits) and `lichessTokenStatus().exhausted` is true so
 * health checks can flag it.
 *
 * Changing the env values (e.g. a secret manager pushing a new token) resets
 * the rejected set on the next request, so rotation needs no restart.
 */
import { createHash } from 'node:crypto';
import logger from '../logger.js';

let signature = '';
let tokens: string[] = [];
const rejected = new Set<string>();

function load(env: NodeJS.ProcessEnv = process.env): void {
  const next = [env.LICHESS_API_TOKEN ?? '', ...(env.LICHESS_API_TOKENS ?? '').split(',')]
    .map((t) => t.trim())
    .filter((t, i, all) => t.length > 0 && all.indexOf(t) === i);
  const sig = fingerprint(next.join('\n'));
  if (sig === signature) return;
  signature = sig;
  tokens = next;
  rejected.clear();
}

/** Short, non-reversible identifier safe to log. */
export function fingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 12);
}

/** The token to use for the next request, or undefined to go unauthenticated. */
export function currentLichessToken(): string | undefined {
  load();
  return tokens.find((t) => !rejected.has(t));
}

/**
 * Records that Lichess rejected `token` (HTTP 401: expired or revoked).
 * Returns true when another token is available to retry with.
 */
export function reportLichessTokenRejected(token: string, status = 401): boolean {
  load();
  if (!rejected.has(token)) {
    rejected.add(token);
    const remaining = tokens.filter((t) => !rejected.has(t)).length;
    logger.error(
      {
        provider: 'lichess',
        status,
        token_fingerprint: fingerprint(token),
        remaining_tokens: remaining,
      },
      remaining > 0
        ? 'lichess_token_rejected_rotating'
        : 'lichess_tokens_exhausted_falling_back_to_unauthenticated',
    );
  }
  return currentLichessToken() !== undefined;
}

export interface LichessTokenStatus {
  configured: number;
  rejected: number;
  /** True when tokens were configured and Lichess has rejected all of them. */
  exhausted: boolean;
  activeFingerprint: string | null;
}

export function lichessTokenStatus(): LichessTokenStatus {
  load();
  const active = currentLichessToken();
  return {
    configured: tokens.length,
    rejected: rejected.size,
    exhausted: tokens.length > 0 && active === undefined,
    activeFingerprint: active ? fingerprint(active) : null,
  };
}

/** Test helper: forget rejections and re-read the environment. */
export function resetLichessTokens(): void {
  signature = '';
  tokens = [];
  rejected.clear();
}
