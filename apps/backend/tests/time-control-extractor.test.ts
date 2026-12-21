import { describe, it, expect } from 'vitest';
import {
  normalizeTimeControl,
  extractTimeControlFromLichess,
  extractTimeControlFromChessDotCom,
  extractTimeControl,
} from '../src/services/time-control-extractor.js';

describe('Time Control Extractor', () => {
  describe('normalizeTimeControl', () => {
    it('should normalize bullet', () => {
      expect(normalizeTimeControl('bullet')).toBe('bullet');
      expect(normalizeTimeControl('BULLET')).toBe('bullet');
      expect(normalizeTimeControl('  bullet  ')).toBe('bullet');
    });

    it('should normalize blitz', () => {
      expect(normalizeTimeControl('blitz')).toBe('blitz');
      expect(normalizeTimeControl('BLITZ')).toBe('blitz');
    });

    it('should normalize rapid', () => {
      expect(normalizeTimeControl('rapid')).toBe('rapid');
      expect(normalizeTimeControl('RAPID')).toBe('rapid');
    });

    it('should normalize classical variants', () => {
      expect(normalizeTimeControl('classical')).toBe('classical');
      expect(normalizeTimeControl('classic')).toBe('classical');
      expect(normalizeTimeControl('standard')).toBe('classical');
    });

    it('should return undefined for unsupported speeds', () => {
      expect(normalizeTimeControl('correspondence')).toBeUndefined();
      expect(normalizeTimeControl('unlimited')).toBeUndefined();
      expect(normalizeTimeControl('daily')).toBeUndefined();
      expect(normalizeTimeControl('unknown')).toBeUndefined();
    });

    it('should return undefined for empty/null values', () => {
      expect(normalizeTimeControl('')).toBeUndefined();
      expect(normalizeTimeControl(null)).toBeUndefined();
      expect(normalizeTimeControl(undefined)).toBeUndefined();
    });
  });

  describe('extractTimeControlFromLichess', () => {
    it('should extract bullet from Lichess data', () => {
      const result = extractTimeControlFromLichess({
        speed: 'bullet',
      });
      expect(result.timeControl).toBe('bullet');
      expect(result.error).toBeUndefined();
    });

    it('should extract blitz from Lichess data', () => {
      const result = extractTimeControlFromLichess({
        speed: 'blitz',
      });
      expect(result.timeControl).toBe('blitz');
    });

    it('should extract rapid from Lichess data', () => {
      const result = extractTimeControlFromLichess({
        speed: 'rapid',
      });
      expect(result.timeControl).toBe('rapid');
    });

    it('should extract classical from Lichess data', () => {
      const result = extractTimeControlFromLichess({
        speed: 'classical',
      });
      expect(result.timeControl).toBe('classical');
    });

    it('should error when speed is missing', () => {
      const result = extractTimeControlFromLichess({});
      expect(result.timeControl).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    it('should error on unsupported speed', () => {
      const result = extractTimeControlFromLichess({
        speed: 'correspondence',
      });
      expect(result.timeControl).toBeUndefined();
      expect(result.error).toBeDefined();
    });
  });

  describe('extractTimeControlFromChessDotCom', () => {
    it('should extract bullet from Chess.com data', () => {
      const result = extractTimeControlFromChessDotCom({
        time_class: 'bullet',
      });
      expect(result.timeControl).toBe('bullet');
      expect(result.error).toBeUndefined();
    });

    it('should extract blitz from Chess.com data', () => {
      const result = extractTimeControlFromChessDotCom({
        time_class: 'blitz',
      });
      expect(result.timeControl).toBe('blitz');
    });

    it('should extract rapid from Chess.com data', () => {
      const result = extractTimeControlFromChessDotCom({
        time_class: 'rapid',
      });
      expect(result.timeControl).toBe('rapid');
    });

    it('should error when time_class is missing', () => {
      const result = extractTimeControlFromChessDotCom({});
      expect(result.timeControl).toBeUndefined();
      expect(result.error).toBeDefined();
    });

    it('should error on unsupported time_class', () => {
      const result = extractTimeControlFromChessDotCom({
        time_class: 'daily',
      });
      expect(result.timeControl).toBeUndefined();
      expect(result.error).toBeDefined();
    });
  });

  describe('extractTimeControl', () => {
    it('should extract from Lichess provider', () => {
      const result = extractTimeControl('lichess', {
        speed: 'blitz',
      });
      expect(result.timeControl).toBe('blitz');
    });

    it('should extract from Chess.com provider', () => {
      const result = extractTimeControl('chessdotcom', {
        time_class: 'rapid',
      });
      expect(result.timeControl).toBe('rapid');
    });

    it('should error on unknown provider', () => {
      const result = extractTimeControl('unknown' as any, {});
      expect(result.error).toBeDefined();
    });
  });
});
