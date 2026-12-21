/**
 * Limit/offset pagination for match history (#2533), plus the Elo pairing
 * check (#2530) registered next to it.
 *
 * `GET /api/matches` and `GET /api/matches/player/:playerId` return at most
 * `limit` matches (default 50, max 500), newest first, skipping `offset`.
 * The body stays a plain array, as before; paging metadata goes in headers:
 *
 * - `X-Total-Count`: matches matching the filter, ignoring limit/offset
 * - `X-Limit`, `X-Offset`: the page actually served
 * - `Link`: `rel="next"` / `rel="prev"` URLs when those pages exist
 *
 * All the existing filters (status, platform, token, player, date and stake
 * ranges, ...) still apply. Exports (`/export`, `/history`) are unchanged and
 * stay unpaginated.
 */
import type { Request, Response } from 'express';
import type { FilterQuery } from 'mongoose';

import type { AuthenticatedRequest } from '../middleware/auth';
import { Match, type MatchRecord } from '../models/Match';
import { buildMatchFilter, serializeMatch } from '../services/export';

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 500;

export class PaginationError extends Error {}

function single(value: unknown): unknown {
  return Array.isArray(value) ? value[value.length - 1] : value;
}

function nonNegativeInt(name: string, raw: unknown): number | undefined {
  const value = single(raw);
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new PaginationError(`${name} must be a non-negative integer`);
  }
  return n;
}

/** Parse `limit` (alias `maxResults`) and `offset` (or 1-based `page`). */
export function parsePagination(query: Request['query']): { limit: number; offset: number } {
  const requested = nonNegativeInt('limit', query.limit ?? query.maxResults);
  if (requested === 0) throw new PaginationError('limit must be at least 1');
  if (requested !== undefined && requested > MAX_PAGE_LIMIT) {
    throw new PaginationError(`limit must be at most ${MAX_PAGE_LIMIT}`);
  }
  const limit = requested ?? DEFAULT_PAGE_LIMIT;

  const offset = nonNegativeInt('offset', query.offset);
  const page = nonNegativeInt('page', query.page);
  if (offset !== undefined && page !== undefined) {
    throw new PaginationError('use either offset or page, not both');
  }
  if (page === 0) throw new PaginationError('page starts at 1');
  return { limit, offset: offset ?? (page ? (page - 1) * limit : 0) };
}

function pageLink(req: Request, limit: number, offset: number, rel: string): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(req.query)) {
    if (key === 'offset' || key === 'page' || key === 'limit' || key === 'maxResults') continue;
    for (const v of Array.isArray(value) ? value : [value]) {
      if (typeof v === 'string') params.append(key, v);
    }
  }
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  return `<${req.baseUrl}${req.path}?${params.toString()}>; rel="${rel}"`;
}

async function sendPage(req: Request, res: Response, query: Request['query']): Promise<void> {
  try {
    const { limit, offset } = parsePagination(req.query);
    const address = (req as AuthenticatedRequest).playerAddress ?? '';
    const filter = buildMatchFilter(address, query) as FilterQuery<MatchRecord>;
    const [matches, total] = await Promise.all([
      Match.find(filter)
        .sort({ createdAt: -1, _id: 1 })
        .skip(offset)
        .limit(limit)
        .lean()
        .exec() as Promise<MatchRecord[]>,
      Match.countDocuments(filter).exec(),
    ]);

    const links: string[] = [];
    if (offset + matches.length < total) links.push(pageLink(req, limit, offset + limit, 'next'));
    if (offset > 0) links.push(pageLink(req, limit, Math.max(0, offset - limit), 'prev'));
    res.setHeader('X-Total-Count', String(total));
    res.setHeader('X-Limit', String(limit));
    res.setHeader('X-Offset', String(offset));
    if (links.length) res.setHeader('Link', links.join(', '));
    res.status(200).json(matches.map(serializeMatch));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to list matches';
    res.status(400).json({ error: message });
  }
}

/** `GET /api/matches`: the caller's matches, paginated. */
export async function listMatchesPage(req: Request, res: Response): Promise<void> {
  await sendPage(req, res, req.query);
}

/** `GET /api/matches/player/:playerId`: the caller's matches against `playerId`, paginated. */
export async function listPlayerMatchesPage(req: Request, res: Response): Promise<void> {
  await sendPage(req, res, { ...req.query, player: req.params.playerId });
}

/**
 * `GET /api/matches/elo-check?player1Username=&player2Username=` (#2530):
 * rates a prospective Lichess pairing against the Elo policy so a client can
 * warn or block before creating the match. 200 with the assessment; 400 when a
 * username is missing or the platform isn't Lichess.
 */
export async function eloCheck(req: Request, res: Response): Promise<void> {
  const p1 = single(req.query.player1Username);
  const p2 = single(req.query.player2Username);
  const platform = single(req.query.platform) ?? 'lichess';
  if (typeof p1 !== 'string' || !p1.trim() || typeof p2 !== 'string' || !p2.trim()) {
    res.status(400).json({ error: 'player1Username and player2Username are required' });
    return;
  }
  if (platform !== 'lichess') {
    res.status(400).json({ error: 'Elo checks are only available for lichess' });
    return;
  }
  try {
    const { assessLichessPairing } = await import('../services/elo-matchmaking.js');
    res.status(200).json(await assessLichessPairing(p1.trim(), p2.trim()));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to check ratings';
    res.status(500).json({ error: message });
  }
}
