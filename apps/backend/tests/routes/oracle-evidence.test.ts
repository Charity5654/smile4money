import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createOracleEvidenceRouter } from '../../src/routes/oracle-evidence.js';
import type { EvidenceDeps } from '../../src/services/dispute-evidence.js';
import type { MatchRecord } from '../../src/store/match-store.js';

const match: MatchRecord = {
  matchId: 7,
  player1: 'GAPLAYERONEADDRESS',
  player2: 'GAPPLAYERTWOADDRESS',
  stakeAmount: 1_000_000,
  token: 'CTOKENCONTRACT',
  gameId: 'game-7',
  platform: 'lichess',
  state: 'Completed',
};

function makeDeps(): EvidenceDeps {
  return {
    findMatch: async (gameId) => (gameId === match.gameId ? match : null),
    findMatchById: async (matchId) => (matchId === match.matchId ? match : null),
    listDlqEntries: async () => [],
    fetchProviderResult: async () => ({
      gameId: match.gameId,
      status: 'mate',
      whitePlayer: 'white',
      blackPlayer: 'black',
      result: 'Player1Wins',
    }),
    network: 'testnet',
    escrowContractId: 'CESCROW',
    oracleContractId: 'CORACLE',
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  };
}

describe('GET /api/oracle/evidence/:matchId', () => {
  it('returns evidence and provider data for a match without authentication', async () => {
    const app = express();
    app.use('/evidence', createOracleEvidenceRouter(makeDeps()));

    const response = await request(app).get('/evidence/7');

    expect(response.status).toBe(200);
    expect(response.body.match).toMatchObject({ gameId: 'game-7', matchId: 7 });
    expect(response.body.provider.lookup).toMatchObject({
      status: 'ok',
      gameStatus: 'mate',
      result: 'Player1Wins',
    });
    expect(response.body.ledger).toMatchObject({
      network: 'testnet',
      escrowContractId: 'CESCROW',
      oracleContractId: 'CORACLE',
    });
  });

  it('rejects invalid match IDs', async () => {
    const app = express();
    app.use('/evidence', createOracleEvidenceRouter(makeDeps()));

    expect((await request(app).get('/evidence/not-a-number')).status).toBe(400);
  });

  it('returns not found for a match without recorded evidence', async () => {
    const app = express();
    app.use('/evidence', createOracleEvidenceRouter(makeDeps()));

    const response = await request(app).get('/evidence/999');

    expect(response.status).toBe(404);
  });
});
