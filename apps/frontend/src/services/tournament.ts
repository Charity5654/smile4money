/**
 * Tournament API client
 *
 * Thin wrappers around the backend /api/tournaments REST endpoints.
 * All amounts are kept as strings to avoid JavaScript integer precision loss
 * on large stroop values.
 */

export const API_BASE = '/api/tournaments';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TournamentState = 'Registration' | 'InProgress' | 'Completed' | 'Cancelled';
export type NodeStatus = 'AwaitingFunding' | 'AwaitingResult' | 'Decided';

export interface Tournament {
  tournamentId: number;
  admin: string;
  token: string;
  entryFee: string;
  playerCount: number;
  rounds: number;
  fundedCount: number;
  state: TournamentState;
  champion: string | null;
  createdLedger: number;
  completedLedger: number | null;
  prizeSchedule: string;
  createdAt: number;
  updatedAt: number;
}

export interface BracketNode {
  tournamentId: number;
  round: number;
  nodeIndex: number;
  player1: string | null;
  player2: string | null;
  funded1: boolean;
  funded2: boolean;
  winner: string | null;
  status: NodeStatus;
  resultLedger: number | null;
}

export interface BracketResponse {
  tournament: Tournament;
  /** rounds[r] is the ordered list of nodes for round r. */
  rounds: BracketNode[][];
}

export interface CreateTournamentPayload {
  admin: string;
  token: string;
  /** Entry fee as a string integer (stroops). */
  entryFee: string;
  players: string[];
  prizeSchedule?: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function request<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
  if (!body.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body.data as T;
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

/** List tournaments, optionally filtered by state or admin address. */
export async function listTournaments(params?: {
  state?: TournamentState;
  admin?: string;
  limit?: number;
  offset?: number;
}): Promise<{ tournaments: Tournament[]; limit: number; offset: number }> {
  const q = new URLSearchParams();
  if (params?.state) q.set('state', params.state);
  if (params?.admin) q.set('admin', params.admin);
  if (params?.limit !== undefined) q.set('limit', String(params.limit));
  if (params?.offset !== undefined) q.set('offset', String(params.offset));
  const qs = q.toString();
  return request(`${API_BASE}${qs ? `?${qs}` : ''}`);
}

/** Create a new tournament bracket. Returns the new tournamentId. */
export async function createTournament(
  payload: CreateTournamentPayload,
): Promise<{ tournamentId: number }> {
  return request(`${API_BASE}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** Fetch a single tournament by ID. */
export async function getTournament(id: number): Promise<{ tournament: Tournament }> {
  return request(`${API_BASE}/${id}`);
}

/** Fetch the full bracket node tree for a tournament. */
export async function getBracket(id: number): Promise<BracketResponse> {
  return request(`${API_BASE}/${id}/bracket`);
}

/** Record a player deposit for a tournament. */
export async function recordDeposit(
  tournamentId: number,
  player: string,
): Promise<{ tournament: Tournament }> {
  return request(`${API_BASE}/${tournamentId}/deposit`, {
    method: 'POST',
    body: JSON.stringify({ player }),
  });
}

/** Record the oracle result for a bracket node. */
export async function recordMatchResult(
  tournamentId: number,
  round: number,
  nodeIndex: number,
  winner: string,
  resultLedger?: number,
): Promise<{ tournament: Tournament; node: BracketNode }> {
  return request(
    `${API_BASE}/${tournamentId}/rounds/${round}/nodes/${nodeIndex}/result`,
    {
      method: 'POST',
      body: JSON.stringify({ winner, resultLedger }),
    },
  );
}

/** Cancel a tournament. */
export async function cancelTournament(
  tournamentId: number,
): Promise<{ tournament: Tournament }> {
  return request(`${API_BASE}/${tournamentId}/cancel`, { method: 'POST' });
}
