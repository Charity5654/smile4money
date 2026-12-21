import { describe, it, expect } from 'vitest';
import { validateMatchInput } from '../src/services/validation.js';

describe('Match Input Validation - Time Control', () => {
  const baseValid = {
    player2: 'opponent',
    stakeAmount: 100,
    token: 'USDC',
    gameId: 'game123',
    platform: 'lichess',
  };

  it('should accept valid match without timeControl', () => {
    const result = validateMatchInput(baseValid, 'player1');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.timeControl).toBeUndefined();
    }
  });

  it('should accept bullet timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: 'bullet' },
      'player1',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.timeControl).toBe('bullet');
    }
  });

  it('should accept blitz timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: 'blitz' },
      'player1',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.timeControl).toBe('blitz');
    }
  });

  it('should accept rapid timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: 'rapid' },
      'player1',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.timeControl).toBe('rapid');
    }
  });

  it('should accept classical timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: 'classical' },
      'player1',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.timeControl).toBe('classical');
    }
  });

  it('should reject invalid timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: 'correspondence' },
      'player1',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].field).toBe('timeControl');
      expect(result.errors[0].message).toContain(
        'timeControl must be bullet, blitz, rapid, or classical',
      );
    }
  });

  it('should reject non-string timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: 123 },
      'player1',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.field === 'timeControl')).toBe(true);
    }
  });

  it('should reject empty string timeControl', () => {
    const result = validateMatchInput(
      { ...baseValid, timeControl: '' },
      'player1',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.field === 'timeControl')).toBe(true);
    }
  });

  it('should still validate other fields when timeControl is present', () => {
    const result = validateMatchInput(
      {
        ...baseValid,
        player2: '', // Invalid
        timeControl: 'blitz',
      },
      'player1',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.field === 'player2')).toBe(true);
    }
  });

  it('should validate multiple fields including timeControl', () => {
    const result = validateMatchInput(
      {
        player2: 'opponent',
        stakeAmount: -100, // Invalid
        token: 'USDC',
        gameId: 'game123',
        platform: 'invalid_platform', // Invalid
        timeControl: 'daily', // Invalid
      },
      'player1',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBeGreaterThanOrEqual(3);
      expect(result.errors.some((e) => e.field === 'stakeAmount')).toBe(true);
      expect(result.errors.some((e) => e.field === 'platform')).toBe(true);
      expect(result.errors.some((e) => e.field === 'timeControl')).toBe(true);
    }
  });
});
