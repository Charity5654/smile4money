import { Router } from 'express';
import { ErrorCode, errorEnvelope } from '../errors/errorResponse.js';
import {
  buildEvidenceBundle,
  EvidenceNotFoundError,
  type EvidenceDeps,
} from '../services/dispute-evidence.js';
import type { MatchRecord } from '../store/match-store.js';

async function getEvidenceDeps(): Promise<EvidenceDeps> {
  const [{ matchStore }, queue] = await Promise.all([
    import('../store/index.js'),
    import('../queue.js'),
  ]);
  return {
    findMatch: (gameId) => matchStore.findByGameId(gameId),
    findMatchById: (matchId) => matchStore.findByMatchId(matchId),
    listDlqEntries: queue.listDlqEntries,
    fetchProviderResult: async (match: MatchRecord) => {
      if (match.platform === 'lichess') {
        const { fetchLichessResult } = await import('../fetchers/lichess.js');
        return fetchLichessResult(match.gameId);
      }
      if (match.platform === 'chessdotcom') {
        if (!match.player1Username) {
          throw new Error(
            'match has no recorded Chess.com username to search archives with',
          );
        }
        const { fetchChessDotComResult } =
          await import('../fetchers/chessdotcom.js');
        return fetchChessDotComResult(match.player1Username, match.gameId);
      }
      throw new Error(`unknown platform ${match.platform}`);
    },
    network: process.env.STELLAR_NETWORK ?? 'testnet',
    escrowContractId: process.env.CONTRACT_ESCROW,
    oracleContractId: process.env.CONTRACT_ORACLE,
  };
}

export function createOracleEvidenceRouter(deps?: EvidenceDeps) {
  const router = Router();

  router.get('/:matchId', async (req, res, next) => {
    const matchIdText = req.params.matchId;
    if (!/^\d+$/.test(matchIdText)) {
      return res
        .status(400)
        .json(
          errorEnvelope(
            ErrorCode.VALIDATION_ERROR,
            'matchId must be a non-negative integer',
          ),
        );
    }
    const matchId = Number(matchIdText);
    if (!Number.isSafeInteger(matchId)) {
      return res
        .status(400)
        .json(
          errorEnvelope(
            ErrorCode.VALIDATION_ERROR,
            'matchId must be a non-negative integer',
          ),
        );
    }

    try {
      const evidenceDeps = deps ?? (await getEvidenceDeps());
      const match = await evidenceDeps.findMatchById(matchId);
      if (!match) {
        return res
          .status(404)
          .json(
            errorEnvelope(ErrorCode.NOT_FOUND, 'Evidence could not be found.'),
          );
      }
      const evidence = await buildEvidenceBundle(
        match.gameId,
        evidenceDeps,
      );
      return res.json(evidence);
    } catch (error) {
      if (error instanceof EvidenceNotFoundError) {
        return res
          .status(404)
          .json(
            errorEnvelope(ErrorCode.NOT_FOUND, 'Evidence could not be found.'),
          );
      }
      next(error);
    }
  });

  return router;
}

export default createOracleEvidenceRouter();
