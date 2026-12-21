import { providerMetadata } from '../helpers/provider-metadata.js';
/**
 * #2517: the oracle must settle the players registered on the match, and
 * settle them the right way round. Providers report results by colour
 * (white = "Player1Wins"), so when player 1 played black the verified result
 * has to be flipped, or the escrow pays the loser. `verifyGameResult` applies
 * `orientResultToMatch` with the `colorsSwapped` flag checked here.
 */
import { describe, expect, it } from 'vitest';
import {
  orientResultToMatch,
  verifyPlayerIdentities,
} from '../../src/services/player-identity.js';


const P1 = 'GPLAYER1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const P2 = 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

function game(white: string, black: string, result: 'Player1Wins' | 'Player2Wins' | 'Draw') {
  return {
    ...providerMetadata(),
    gameId: 'lichess-game-abc',
    status: 'finished' as const,
    whitePlayer: white,
    blackPlayer: black,
    result,
  };
}

describe('orientResultToMatch', () => {
  it('keeps the result when player 1 played white', () => {
    expect(orientResultToMatch('Player1Wins', false)).toBe('Player1Wins');
    expect(orientResultToMatch('Player2Wins', false)).toBe('Player2Wins');
  });
  it('flips a decisive result when player 1 played black', () => {
    expect(orientResultToMatch('Player1Wins', true)).toBe('Player2Wins');
    expect(orientResultToMatch('Player2Wins', true)).toBe('Player1Wins');
  });
  it('leaves draws and unfinished games alone', () => {
    expect(orientResultToMatch('Draw', true)).toBe('Draw');
    expect(orientResultToMatch(null, true)).toBeNull();
  });
});

describe('verifyPlayerIdentities reports the colour mapping', () => {
  const match = {} as never;
  const ids = { player1Address: P1, player1Username: 'Alice', player2Address: P2, player2Username: 'bob', platform: 'lichess' };
  it('marks player 1 on white as not swapped', () => {
    expect(verifyPlayerIdentities(match, game('alice', 'BOB', 'Draw') as never, ids)).toEqual({
      valid: true,
      colorsSwapped: false,
    });
  });
  it('marks player 1 on black as swapped', () => {
    expect(verifyPlayerIdentities(match, game('bob', 'alice', 'Draw') as never, ids)).toEqual({
      valid: true,
      colorsSwapped: true,
    });
  });
  it('rejects a game between other players', () => {
    const r = verifyPlayerIdentities(match, game('charlie', 'david', 'Draw') as never, ids);
    expect(r.valid).toBe(false);
    expect(r.colorsSwapped).toBeUndefined();
  });
});
