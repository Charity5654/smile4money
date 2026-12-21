import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

vi.mock('../src/services/batch.js', () => ({
  createMatchesAtomically: vi.fn(),
  findExistingGameIds: vi.fn(),
  validateBatch: vi.fn(),
}));
vi.mock('../src/services/validation.js', () => ({
  validateMatchInput: vi.fn(),
}));

import matchRouter from '../src/routes/matches.js';
import { Match } from '../src/models/Match.js';

const address = 'GPLAYER1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const token = jwt.sign({ address }, 'test-secret', { expiresIn: '1h' });

function createApp() {
  const app = express();
  app.use('/api/matches', matchRouter);
  return app;
}

describe('lazy match details', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses a summary projection for the match list', async () => {
    const query = {
      sort: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue([{ matchId: 7, gameId: 'game-7' }]),
    };
    const find = vi.spyOn(Match, 'find').mockReturnValue(query as never);

    const response = await request(createApp())
      .get('/api/matches')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(query.select).toHaveBeenCalledWith(
      '-evidence -submission -resultSubmission -retryHistory -submissionAttempts',
    );
    expect(find).toHaveBeenCalledOnce();
  });

  it('loads full details for a match owned by the authenticated player', async () => {
    const match = {
      matchId: 7,
      gameId: 'game-7',
      evidence: { provider: 'lichess' },
      retryHistory: [{ attempt: 1 }],
    };
    const query = {
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue(match),
    };
    const findOne = vi.spyOn(Match, 'findOne').mockReturnValue(query as never);

    const response = await request(createApp())
      .get('/api/matches/7')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.evidence).toEqual(match.evidence);
    expect(response.body.retryHistory).toEqual(match.retryHistory);
    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        $and: expect.arrayContaining([
          expect.objectContaining({
            $or: expect.arrayContaining([
              { player1: address },
              { player2: address },
            ]),
          }),
          { matchId: 7 },
        ]),
      }),
    );
  });
});
