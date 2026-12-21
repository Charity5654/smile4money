import { describe, it, expect } from 'vitest';
import { validateMatchInput } from '../src/services/validation';

describe('Handicap Configuration - Validation Tests', () => {
  const testAddress = 'GPLAYER1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

  describe('Fair-play matches (no handicap)', () => {
    it('accepts a match with no handicap fields', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBeUndefined();
        expect(result.value.handicapValue).toBeUndefined();
        expect(result.value.handicapSide).toBeUndefined();
      }
    });

    it('accepts a match with handicapType set to "none"', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'none',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBeUndefined();
      }
    });
  });

  describe('Odds handicap configuration', () => {
    it('accepts a match with odds handicap for player1', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 2,
        handicapSide: 'player1',
        handicapDescription: 'Player 2 gives 2:1 odds',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBe('odds');
        expect(result.value.handicapValue).toBe(2);
        expect(result.value.handicapSide).toBe('player1');
        expect(result.value.handicapDescription).toBe('Player 2 gives 2:1 odds');
      }
    });

    it('accepts a match with odds handicap for player2', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 3,
        handicapSide: 'player2',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBe('odds');
        expect(result.value.handicapSide).toBe('player2');
      }
    });

    it('accepts zero handicap value', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 0,
        handicapSide: 'player1',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapValue).toBe(0);
      }
    });
  });

  describe('Material handicap configuration', () => {
    it('accepts a material handicap without pawn for player2', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'material',
        handicapValue: 1,
        handicapSide: 'player2',
        handicapDescription: 'Player 2 plays without a pawn',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBe('material');
        expect(result.value.handicapSide).toBe('player2');
      }
    });

    it('accepts alternating handicap side', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'material',
        handicapValue: 2,
        handicapSide: 'alternating',
        handicapDescription: 'Players alternate who receives the handicap',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapSide).toBe('alternating');
      }
    });
  });

  describe('Handicap validation errors', () => {
    it('rejects invalid handicapType', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'invalid',
        handicapSide: 'player1',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapType',
            message: expect.stringContaining('handicapType must be'),
          })
        );
      }
    });

    it('rejects negative handicapValue', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: -1,
        handicapSide: 'player1',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapValue',
          })
        );
      }
    });

    it('rejects non-integer handicapValue', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 1.5,
        handicapSide: 'player1',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapValue',
          })
        );
      }
    });

    it('rejects invalid handicapSide', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 2,
        handicapSide: 'both',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapSide',
            message: expect.stringContaining('handicapSide must be'),
          })
        );
      }
    });

    it('requires handicapSide when handicapType is specified', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 2,
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapSide',
            message: expect.stringContaining('handicapSide is required'),
          })
        );
      }
    });

    it('rejects handicapDescription that is too long', () => {
      const longDescription = 'a'.repeat(501);
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 2,
        handicapSide: 'player1',
        handicapDescription: longDescription,
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapDescription',
          })
        );
      }
    });

    it('rejects non-string handicapDescription', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'odds',
        handicapValue: 2,
        handicapSide: 'player1',
        handicapDescription: 123,
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContainEqual(
          expect.objectContaining({
            field: 'handicapDescription',
          })
        );
      }
    });
  });

  describe('Case-insensitive handicap fields', () => {
    it('normalizes handicapType to lowercase', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'ODDS',
        handicapSide: 'PLAYER1',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBe('odds');
        expect(result.value.handicapSide).toBe('player1');
      }
    });

    it('normalizes mixed case handicap fields', () => {
      const input = {
        player2: 'GPLAYER2BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        stakeAmount: 100,
        token: 'XLM',
        gameId: 'game-123',
        platform: 'lichess',
        handicapType: 'Material',
        handicapSide: 'AlTeRnAtInG',
      };
      const result = validateMatchInput(input, testAddress);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.handicapType).toBe('material');
        expect(result.value.handicapSide).toBe('alternating');
      }
    });
  });
});
