import { verifyGameResult } from './oracle-service.js';
import type { MatchStore } from '../store/match-store.js';
import type { EvidenceStore } from '../store/evidence-store.js';
/**
 * Game poller implementation — bridges chess platform APIs to the polling worker.
 *
 * This module:
 * 1. Fetches game results from Lichess/Chess.com APIs
 * 2. Translates API responses to polling job status
 * 3. Handles API-specific logic (e.g. Chess.com username lookups)
 * 4. Distinguishes between "game in progress", "completed", and "error" states
 */

import { fetchLichessResult, GameNotFoundError } from '../fetchers/lichess.js';
import {
  fetchChessDotComResult,
  RateLimitError,
} from '../fetchers/chessdotcom.js';
import type { GamePoller, PollJob, PollJobStatus } from './polling.js';
import logger from '../logger.js';
import { ProviderFetchError } from '../fetchers/provider-validation.js';
import { providerBackpressure } from './provider-backpressure.js';

/**
 * Create a game poller that fetches results from chess platform APIs.
 *
 * Handles:
 * - GameNotFoundError → stop polling
 * - Transient provider failures → retry within the worker attempt budget
 * - Invalid evidence/access failures → immediate operator review
 * - Rate limits → retry on a later polling cycle
 * - Game in progress (result === null) → 'in_progress' status
 * - Game completed (result !== null) → 'completed' status with result
 */
export class ChessPlatformPoller implements GamePoller {
  constructor(
    private matches?: Pick<MatchStore, 'findByGameId' | 'count'>,
    private evidence?: EvidenceStore,
  ) {}
  /**
   * Poll a single game and return its status.
   *
   * @returns PollJobStatus with status='in_progress', 'completed', or 'failed'
   */
  async poll(job: PollJob): Promise<PollJobStatus> {
    // (#2521) While a provider is in a rate-limit backoff window, do not call it
    // at all. The job stays queued and is retried once the window closes.
    const backoffMs = providerBackpressure.remainingMs(job.platform);
    if (backoffMs > 0) {
      return {
        status: 'in_progress',
        reason: `Provider ${job.platform} rate limited; backing off for ${Math.ceil(backoffMs / 1000)}s`,
      };
    }
    try {
      if (this.matches) {
        const match = await this.matches.findByGameId(job.gameId);
        if (match && match.status === 'adjourned') {
          logger.info(
            {
              match_id: job.matchId,
              game_id: job.gameId,
              platform: job.platform,
              adjourned_at: match.adjournedAt ?? null,
              resumption_url: match.resumptionUrl ?? null,
            },
            'game_poll_skipped_adjourned',
          );
          return {
            status: 'in_progress',
            reason: 'Game adjourned; polling paused until resumption is recorded',
          };
        }
      }
      if (this.matches && this.evidence) {
        const verified = await verifyGameResult(
          this.matches,
          {
            matchId: job.matchId,
            gameId: job.gameId,
            platform: job.platform,
            username: job.username,
          },
          this.evidence,
        );
        providerBackpressure.recordSuccess(job.platform);
        if (!verified.ok) {
          if (verified.status === 425) {
            return { status: 'in_progress', reason: verified.error };
          }
          return {
            status:
              verified.status === 409 || verified.status === 400
                ? 'review_required'
                : 'failed',
            reason: verified.error,
          };
        }
        if (verified.status === 'cancelled') {
          return { status: 'cancelled', decisionId: verified.decisionId };
        }
        return verified.result === null
          ? { status: 'in_progress' }
          : {
              status: 'completed',
              result: verified.result,
              decisionId: verified.decisionId,
            };
      }
      let result;

      if (job.platform === 'lichess') {
        result = await fetchLichessResult(job.gameId);
        providerBackpressure.recordSuccess(job.platform);
      } else if (job.platform === 'chessdotcom') {
        if (!job.username) {
          return {
            status: 'failed',
            reason: 'Chess.com requires username; job missing username field',
          };
        }
        result = await fetchChessDotComResult(job.username, job.gameId);
        providerBackpressure.recordSuccess(job.platform);
      } else {
        return {
          status: 'failed',
          reason: `Unknown platform: ${job.platform}`,
        };
      }

      if (result.status === 'cancelled') {
        logger.info(
          { match_id: job.matchId, game_id: job.gameId, platform: job.platform },
          'game_aborted_refund_required',
        );
        return { status: 'cancelled' };
      }

      // Check if game is still in progress
      if (result.result === null) {
        const isAdjourned = result.status === 'adjourned';
        logger.info(
          {
            match_id: job.matchId,
            game_id: job.gameId,
            platform: job.platform,
            status: result.status,
            adjourned: isAdjourned,
          },
          isAdjourned ? 'game_adjourned' : 'game_still_in_progress',
        );

        return {
          status: 'in_progress',
          ...(isAdjourned
            ? { reason: 'Game adjourned; polling paused until resumption is recorded' }
            : {}),
        };
      }

      // Game completed (including resumed games that finished after resumption)
      logger.info(
        {
          match_id: job.matchId,
          game_id: job.gameId,
          platform: job.platform,
          result: result.result,
          status: result.status,
        },
        'game_completed',
      );

      return {
        status: 'completed',
        result: result.result,
      };
    } catch (err) {
      if (err instanceof ProviderFetchError) {
        return { status: 'failed', action: err.policy, reason: err.message };
      }
      // Handle rate limit errors — return 'in_progress' to retry
      if (err instanceof RateLimitError) {
        providerBackpressure.recordRateLimit(job.platform, err.retryAfterMs);
        logger.warn(
          {
            match_id: job.matchId,
            game_id: job.gameId,
            platform: job.platform,
          },
          'game_poll_rate_limited_will_retry',
        );

        return {
          status: 'in_progress',
          reason: 'Rate limited by API, will retry',
        };
      }

      // Handle specific error types
      if (err instanceof GameNotFoundError) {
        logger.error(
          {
            match_id: job.matchId,
            game_id: job.gameId,
            platform: job.platform,
          },
          'game_not_found',
        );

        return {
          status: 'failed',
          reason: `Game not found: ${err.message}`,
          action: 'stop',
        };
      }

      // Generic API error
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        {
          match_id: job.matchId,
          game_id: job.gameId,
          platform: job.platform,
          error: message,
        },
        'game_poll_api_error',
      );

      return {
        status: 'failed',
        reason: `API error: ${message}`,
      };
    }
  }
}

export default ChessPlatformPoller;
