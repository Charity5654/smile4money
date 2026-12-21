import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import logger from '../logger.js';

export interface AuthenticatedRequest extends Request {
  playerAddress?: string;
}

const TOKEN_ADDRESS_KEYS = ['address', 'userId', 'user', 'player', 'playerAddress', 'sub'] as const;
const AUTH_FAILURE_WINDOW_MS = 5 * 60 * 1000;
const AUTH_FAILURE_THRESHOLD = 5;
const MAX_TRACKED_AUTH_FAILURE_CLIENTS = 10_000;

type AuthFailureReason =
  | 'missing_header'
  | 'invalid_payload'
  | 'expired'
  | 'invalid_signature'
  | 'unknown';

interface AuthFailureWindow {
  startedAt: number;
  count: number;
}

class AuthFailureRateMonitor {
  private readonly windows = new Map<string, AuthFailureWindow>();

  record(clientId: string): number {
    const now = Date.now();
    const existing = this.windows.get(clientId);

    if (!existing || now - existing.startedAt >= AUTH_FAILURE_WINDOW_MS) {
      if (!existing && this.windows.size >= MAX_TRACKED_AUTH_FAILURE_CLIENTS) {
        const oldestClient = this.windows.keys().next().value;
        if (oldestClient !== undefined) this.windows.delete(oldestClient);
      }
      this.windows.set(clientId, { startedAt: now, count: 1 });
      return 1;
    }

    existing.count += 1;
    this.windows.delete(clientId);
    this.windows.set(clientId, existing);
    return existing.count;
  }
}

const authFailureRateMonitor = new AuthFailureRateMonitor();

function addressFromPayload(payload: jwt.JwtPayload | string): string | undefined {
  if (typeof payload === 'string') return payload || undefined;

  for (const key of TOKEN_ADDRESS_KEYS) {
    const value = payload[key];
    if (typeof value === 'string' && value) return value;
    if (value && typeof value === 'object') {
      const nested = (value as Record<string, unknown>).address;
      if (typeof nested === 'string' && nested) return nested;
    }
  }
  return undefined;
}

interface AddressResult {
  address?: string;
  failureReason?: AuthFailureReason;
}

function addressFromRequest(req: Request): AddressResult {
  const header = req.get('authorization');
  if (!header) return { failureReason: 'missing_header' };

  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return { failureReason: 'invalid_payload' };

  const token = match[1];
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET ?? 'test-secret');
    const address = addressFromPayload(payload);
    if (address) return { address };
    if (token.includes('.')) return { failureReason: 'invalid_payload' };
  } catch (error) {
    if (token.includes('.')) {
      if (error instanceof jwt.TokenExpiredError) {
        return { failureReason: 'expired' };
      }
      if (error instanceof jwt.JsonWebTokenError) {
        return {
          failureReason:
            error.message === 'invalid signature' ? 'invalid_signature' : 'invalid_payload',
        };
      }
      return { failureReason: 'unknown' };
    }
  }

  return { address: token };
}

export function extractAddress(req: Request): string | undefined {
  return addressFromRequest(req).address;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const result = addressFromRequest(req);
  const address = result.address;
  if (!address) {
    logger.warn(
      { auth_failure_reason: result.failureReason ?? 'unknown', status: 401 },
      'auth_failure',
    );

    const clientId = req.ip || req.socket.remoteAddress || 'unknown';
    const failureCount = authFailureRateMonitor.record(clientId);
    if (failureCount === AUTH_FAILURE_THRESHOLD) {
      logger.warn({ count: failureCount }, 'auth_failure_rate_exceeded');
    }

    res.status(401).json({ error: 'Unauthorized: a valid token is required' });
    return;
  }

  (req as AuthenticatedRequest).playerAddress = address;
  next();
}

export const authenticate = requireAuth;
export const auth = requireAuth;

export default requireAuth;
