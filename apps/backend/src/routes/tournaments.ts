/**
 * Tournament Routes
 *
 * REST endpoints for creating and managing single-elimination tournament
 * brackets. These endpoints mirror the on-chain TournamentBracket contract
 * operations, keeping the off-chain store in sync so clients can query
 * bracket state without hitting the Soroban RPC directly.
 *
 * Base path: /api/tournaments
 *
 * | Method | Path                                              | Description                        |
 * |--------|---------------------------------------------------|------------------------------------|
 * | GET    | /                                                 | List tournaments (filterable)      |
 * | POST   | /                                                 | Create a tournament                |
 * | GET    | /:id                                              | Get a single tournament            |
 * | GET    | /:id/bracket                                      | Full bracket node tree             |
 * | POST   | /:id/deposit                                      | Record a player deposit            |
 * | POST   | /:id/rounds/:round/nodes/:node/result             | Record a match result              |
 * | POST   | /:id/cancel                                       | Cancel a tournament                |
 */

import { Router, type Request, type Response } from 'express';
import { tournamentStore } from '../store/tournament-index.js';
import type { TournamentState } from '../store/tournament-store.js';

export const tournamentsRouter = Router();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ok(res: Response, data: unknown, status = 200): void {
  res.status(status).json({ ok: true, data });
}

function fail(res: Response, message: string, status = 400): void {
  res.status(status).json({ ok: false, error: message });
}

function idParam(req: Request): number | null {
  const v = Number(req.params.id);
  return Number.isInteger(v) && v > 0 ? v : null;
}

// ---------------------------------------------------------------------------
// GET /api/tournaments
// ---------------------------------------------------------------------------

tournamentsRouter.get('/', async (req: Request, res: Response) => {
  try {
    const state = req.query.state as TournamentState | undefined;
    const admin = req.query.admin as string | undefined;
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const offset = req.query.offset !== undefined ? Number(req.query.offset) : 0;

    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return fail(res, 'limit must be an integer between 1 and 200');
    }
    if (!Number.isInteger(offset) || offset < 0) {
      return fail(res, 'offset must be a non-negative integer');
    }

    const validStates: TournamentState[] = ['Registration', 'InProgress', 'Completed', 'Cancelled'];
    if (state !== undefined && !validStates.includes(state)) {
      return fail(res, `state must be one of: ${validStates.join(', ')}`);
    }

    const tournaments = await tournamentStore.listTournaments({ state, admin, limit, offset });
    return ok(res, { tournaments, limit, offset });
  } catch (err) {
    return fail(res, err instanceof Error ? err.message : 'Failed to list tournaments', 500);
  }
});

// ---------------------------------------------------------------------------
// POST /api/tournaments
// ---------------------------------------------------------------------------

tournamentsRouter.post('/', async (req: Request, res: Response) => {
  try {
    const { admin, token, entryFee, players, prizeSchedule } = req.body as {
      admin?: unknown;
      token?: unknown;
      entryFee?: unknown;
      players?: unknown;
      prizeSchedule?: unknown;
    };

    if (typeof admin !== 'string' || admin.trim() === '') {
      return fail(res, 'admin must be a non-empty string');
    }
    if (typeof token !== 'string' || token.trim() === '') {
      return fail(res, 'token must be a non-empty string');
    }
    if (typeof entryFee !== 'string' || !/^\d+$/.test(entryFee)) {
      return fail(res, 'entryFee must be a non-negative integer string');
    }
    if (!Array.isArray(players) || players.length < 2) {
      return fail(res, 'players must be an array of at least 2 addresses');
    }
    if (players.some((p) => typeof p !== 'string' || p.trim() === '')) {
      return fail(res, 'every player must be a non-empty string address');
    }
    const n = players.length;
    if ((n & (n - 1)) !== 0) {
      return fail(res, 'player count must be a power of two');
    }
    if (n > 64) {
      return fail(res, 'player count must not exceed 64');
    }
    if (prizeSchedule !== undefined) {
      if (
        !Array.isArray(prizeSchedule) ||
        prizeSchedule.some((p) => typeof p !== 'string' || !/^\d+$/.test(p))
      ) {
        return fail(res, 'prizeSchedule must be an array of non-negative integer strings');
      }
    }

    const tournamentId = await tournamentStore.createTournament({
      admin: admin.trim(),
      token: token.trim(),
      entryFee,
      players: players.map((p: string) => p.trim()),
      prizeSchedule: prizeSchedule as string[] | undefined,
    });

    return ok(res, { tournamentId }, 201);
  } catch (err) {
    return fail(res, err instanceof Error ? err.message : 'Failed to create tournament', 500);
  }
});

// ---------------------------------------------------------------------------
// GET /api/tournaments/:id
// ---------------------------------------------------------------------------

tournamentsRouter.get('/:id', async (req: Request, res: Response) => {
  const id = idParam(req);
  if (id === null) return fail(res, 'id must be a positive integer');

  try {
    const tournament = await tournamentStore.getTournament(id);
    if (!tournament) return fail(res, `Tournament ${id} not found`, 404);
    return ok(res, { tournament });
  } catch (err) {
    return fail(res, err instanceof Error ? err.message : 'Failed to get tournament', 500);
  }
});

// ---------------------------------------------------------------------------
// GET /api/tournaments/:id/bracket
// ---------------------------------------------------------------------------

tournamentsRouter.get('/:id/bracket', async (req: Request, res: Response) => {
  const id = idParam(req);
  if (id === null) return fail(res, 'id must be a positive integer');

  try {
    const tournament = await tournamentStore.getTournament(id);
    if (!tournament) return fail(res, `Tournament ${id} not found`, 404);

    const nodes = await tournamentStore.getNodes(id);

    // Group nodes by round for a bracket-shaped response.
    const rounds: Array<typeof nodes> = Array.from({ length: tournament.rounds }, () => []);
    for (const node of nodes) {
      rounds[node.round]?.push(node);
    }

    return ok(res, {
      tournament,
      rounds,
    });
  } catch (err) {
    return fail(res, err instanceof Error ? err.message : 'Failed to get bracket', 500);
  }
});

// ---------------------------------------------------------------------------
// POST /api/tournaments/:id/deposit
// ---------------------------------------------------------------------------

tournamentsRouter.post('/:id/deposit', async (req: Request, res: Response) => {
  const id = idParam(req);
  if (id === null) return fail(res, 'id must be a positive integer');

  try {
    const { player } = req.body as { player?: unknown };
    if (typeof player !== 'string' || player.trim() === '') {
      return fail(res, 'player must be a non-empty string address');
    }

    await tournamentStore.recordDeposit(id, player.trim());
    const tournament = await tournamentStore.getTournament(id);
    return ok(res, { tournament });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to record deposit';
    const status = msg.includes('not found') ? 404 : msg.includes('finished') ? 409 : 400;
    return fail(res, msg, status);
  }
});

// ---------------------------------------------------------------------------
// POST /api/tournaments/:id/rounds/:round/nodes/:node/result
// ---------------------------------------------------------------------------

tournamentsRouter.post(
  '/:id/rounds/:round/nodes/:node/result',
  async (req: Request, res: Response) => {
    const id = idParam(req);
    if (id === null) return fail(res, 'id must be a positive integer');

    const round = Number(req.params.round);
    const nodeIndex = Number(req.params.node);
    if (!Number.isInteger(round) || round < 0) return fail(res, 'round must be a non-negative integer');
    if (!Number.isInteger(nodeIndex) || nodeIndex < 0) return fail(res, 'node must be a non-negative integer');

    try {
      const { winner, resultLedger } = req.body as {
        winner?: unknown;
        resultLedger?: unknown;
      };
      if (typeof winner !== 'string' || winner.trim() === '') {
        return fail(res, 'winner must be a non-empty string address');
      }
      const ledger =
        resultLedger !== undefined && typeof resultLedger === 'number'
          ? resultLedger
          : 0;

      await tournamentStore.recordMatchResult(id, round, nodeIndex, winner.trim(), ledger);
      const tournament = await tournamentStore.getTournament(id);
      const node = await tournamentStore.getNode(id, round, nodeIndex);
      return ok(res, { tournament, node });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to record result';
      const status =
        msg.includes('not found') ? 404 :
        msg.includes('finished') ? 409 :
        msg.includes('not awaiting') ? 409 : 400;
      return fail(res, msg, status);
    }
  },
);

// ---------------------------------------------------------------------------
// POST /api/tournaments/:id/cancel
// ---------------------------------------------------------------------------

tournamentsRouter.post('/:id/cancel', async (req: Request, res: Response) => {
  const id = idParam(req);
  if (id === null) return fail(res, 'id must be a positive integer');

  try {
    await tournamentStore.cancelTournament(id);
    const tournament = await tournamentStore.getTournament(id);
    return ok(res, { tournament });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to cancel tournament';
    const status = msg.includes('not found') ? 404 : msg.includes('already finished') ? 409 : 400;
    return fail(res, msg, status);
  }
});
