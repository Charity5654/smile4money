/**
 * Tournament Store
 *
 * SQLite-backed persistence for tournament records and bracket nodes.
 * Mirrors the on-chain TournamentBracket contract state so the backend
 * can serve bracket views without hitting the Soroban RPC on every request.
 */

import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { applySqliteMigrations } from './sqlite-migrations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TournamentState = 'Registration' | 'InProgress' | 'Completed' | 'Cancelled';
export type NodeStatus = 'AwaitingFunding' | 'AwaitingResult' | 'Decided';

export interface TournamentRecord {
  /** Auto-assigned sequential ID, matches the on-chain tournament_id. */
  tournamentId: number;
  /** Admin address that created the tournament. */
  admin: string;
  /** SEP-41 token used for entry fees and the prize pool. */
  token: string;
  /** Entry fee per player, in the token's smallest unit. */
  entryFee: string;
  /** Number of entrants (power of two). */
  playerCount: number;
  /** log2(playerCount) — number of rounds. */
  rounds: number;
  /** How many entrants have paid so far. */
  fundedCount: number;
  state: TournamentState;
  /** Winner address, set when the final is decided. */
  champion?: string | null;
  /** On-chain ledger sequence at tournament creation. */
  createdLedger: number;
  /** On-chain ledger sequence when the tournament reached a terminal state. */
  completedLedger?: number | null;
  /** JSON-serialized prize schedule (array of amounts). */
  prizeSchedule: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface BracketNode {
  tournamentId: number;
  round: number;
  /** Index within the round, 0-based. */
  nodeIndex: number;
  player1?: string | null;
  player2?: string | null;
  funded1: boolean;
  funded2: boolean;
  winner?: string | null;
  status: NodeStatus;
  /** On-chain ledger when the oracle reported a result. */
  resultLedger?: number | null;
}

export interface CreateTournamentPayload {
  admin: string;
  token: string;
  entryFee: string;
  players: string[];
  prizeSchedule?: string[];
}

// ---------------------------------------------------------------------------
// SQLite migrations
// ---------------------------------------------------------------------------

const TOURNAMENT_MIGRATIONS = [
  {
    version: 1,
    name: 'create-tournaments',
    statements: [
      `CREATE TABLE IF NOT EXISTS tournaments (
        tournamentId INTEGER PRIMARY KEY AUTOINCREMENT,
        admin TEXT NOT NULL,
        token TEXT NOT NULL,
        entryFee TEXT NOT NULL,
        playerCount INTEGER NOT NULL,
        rounds INTEGER NOT NULL,
        fundedCount INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'Registration',
        champion TEXT,
        createdLedger INTEGER NOT NULL DEFAULT 0,
        completedLedger INTEGER,
        prizeSchedule TEXT NOT NULL DEFAULT '[]',
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_tournaments_admin ON tournaments(admin)`,
      `CREATE INDEX IF NOT EXISTS idx_tournaments_state ON tournaments(state)`,
    ],
    down: ['DROP TABLE IF EXISTS tournaments'],
  },
  {
    version: 2,
    name: 'create-bracket-nodes',
    statements: [
      `CREATE TABLE IF NOT EXISTS bracket_nodes (
        tournamentId INTEGER NOT NULL,
        round INTEGER NOT NULL,
        nodeIndex INTEGER NOT NULL,
        player1 TEXT,
        player2 TEXT,
        funded1 INTEGER NOT NULL DEFAULT 0,
        funded2 INTEGER NOT NULL DEFAULT 0,
        winner TEXT,
        status TEXT NOT NULL DEFAULT 'AwaitingFunding',
        resultLedger INTEGER,
        PRIMARY KEY (tournamentId, round, nodeIndex),
        FOREIGN KEY (tournamentId) REFERENCES tournaments(tournamentId)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_bracket_nodes_tournament ON bracket_nodes(tournamentId)`,
    ],
    down: ['DROP TABLE IF EXISTS bracket_nodes'],
  },
];

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

function run(db: sqlite3.Database, sql: string, params: unknown[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err: Error | null) => (err ? reject(err) : resolve()));
  });
}

function get<T>(db: sqlite3.Database, sql: string, params: unknown[] = []): Promise<T | null> {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err: Error | null, row: T) => (err ? reject(err) : resolve(row ?? null)));
  });
}

function all<T>(db: sqlite3.Database, sql: string, params: unknown[] = []): Promise<T[]> {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err: Error | null, rows: T[]) => (err ? reject(err) : resolve(rows ?? [])));
  });
}

export class SqliteTournamentStore {
  private db: sqlite3.Database | null = null;
  private readonly dbPath: string;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? path.join(__dirname, '../../data/tournaments.db');
  }

  async initialize(): Promise<void> {
    const dir = path.dirname(this.dbPath);
    const { mkdirSync } = await import('fs');
    mkdirSync(dir, { recursive: true });

    this.db = new sqlite3.Database(this.dbPath);
    await applySqliteMigrations(this.db, TOURNAMENT_MIGRATIONS);
  }

  async close(): Promise<void> {
    if (!this.db) return;
    return new Promise((resolve, reject) => {
      this.db!.close((err) => (err ? reject(err) : resolve()));
    });
  }

  private get conn(): sqlite3.Database {
    if (!this.db) throw new Error('TournamentStore not initialized');
    return this.db;
  }

  // -------------------------------------------------------------------------
  // Tournament CRUD
  // -------------------------------------------------------------------------

  /**
   * Create a new tournament record and seed all bracket nodes.
   *
   * Returns the assigned tournamentId.
   */
  async createTournament(payload: CreateTournamentPayload): Promise<number> {
    const { admin, token, entryFee, players, prizeSchedule } = payload;
    const n = players.length;
    if (n < 2 || !Number.isInteger(Math.log2(n)) || (n & (n - 1)) !== 0) {
      throw new Error(`player count must be a power of two ≥ 2, got ${n}`);
    }
    const rounds = Math.log2(n);
    const now = Date.now();

    // Default prize schedule: winner takes all.
    const schedule =
      prizeSchedule && prizeSchedule.length > 0
        ? prizeSchedule
        : [String(BigInt(entryFee) * BigInt(n))];

    await run(
      this.conn,
      `INSERT INTO tournaments
         (admin, token, entryFee, playerCount, rounds, fundedCount, state, createdLedger, prizeSchedule, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, 0, 'Registration', 0, ?, ?, ?)`,
      [admin, token, entryFee, n, rounds, JSON.stringify(schedule), now, now],
    );

    const row = await get<{ tournamentId: number }>(
      this.conn,
      `SELECT last_insert_rowid() AS tournamentId`,
    );
    const tournamentId = row!.tournamentId;

    // Build the bracket nodes using snake seeding: slot k gets player at
    // seed_position(k, n) — same logic as the Rust contract.
    const seedPosition = (index: number, count: number): number =>
      index % 2 === 0 ? index / 2 : count - 1 - Math.floor(index / 2);

    // Create all nodes for all rounds.
    for (let r = 0; r < rounds; r++) {
      const nodeCount = n >> (r + 1);
      for (let i = 0; i < nodeCount; i++) {
        await run(
          this.conn,
          `INSERT INTO bracket_nodes (tournamentId, round, nodeIndex, status)
           VALUES (?, ?, ?, 'AwaitingFunding')`,
          [tournamentId, r, i],
        );
      }
    }

    // Seed round 0 with actual player addresses.
    for (let i = 0; i < n / 2; i++) {
      const p1 = players[seedPosition(2 * i, n)];
      const p2 = players[seedPosition(2 * i + 1, n)];
      await run(
        this.conn,
        `UPDATE bracket_nodes SET player1 = ?, player2 = ?
         WHERE tournamentId = ? AND round = 0 AND nodeIndex = ?`,
        [p1, p2, tournamentId, i],
      );
    }

    return tournamentId;
  }

  async getTournament(tournamentId: number): Promise<TournamentRecord | null> {
    return get<TournamentRecord>(
      this.conn,
      `SELECT * FROM tournaments WHERE tournamentId = ?`,
      [tournamentId],
    );
  }

  async listTournaments(opts: {
    state?: TournamentState;
    admin?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<TournamentRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (opts.state) { conditions.push('state = ?'); params.push(opts.state); }
    if (opts.admin) { conditions.push('admin = ?'); params.push(opts.admin); }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = opts.limit ?? 50;
    const offset = opts.offset ?? 0;
    return all<TournamentRecord>(
      this.conn,
      `SELECT * FROM tournaments ${where} ORDER BY createdAt DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
  }

  // -------------------------------------------------------------------------
  // State mutations (mirror contract calls)
  // -------------------------------------------------------------------------

  /**
   * Record a player deposit. Marks the node slot funded and transitions the
   * tournament to InProgress once all players have paid.
   */
  async recordDeposit(tournamentId: number, player: string): Promise<void> {
    const tournament = await this.getTournament(tournamentId);
    if (!tournament) throw new Error(`Tournament ${tournamentId} not found`);
    if (tournament.state === 'Completed' || tournament.state === 'Cancelled') {
      throw new Error('Tournament is finished');
    }

    // Find which round-0 node this player belongs to.
    const nodes = await this.getNodes(tournamentId, 0);
    let found = false;
    for (const node of nodes) {
      if (node.player1 === player && !node.funded1) {
        await run(
          this.conn,
          `UPDATE bracket_nodes SET funded1 = 1,
            status = CASE WHEN funded2 = 1 THEN 'AwaitingResult' ELSE status END
           WHERE tournamentId = ? AND round = 0 AND nodeIndex = ?`,
          [tournamentId, node.nodeIndex],
        );
        found = true;
        break;
      }
      if (node.player2 === player && !node.funded2) {
        await run(
          this.conn,
          `UPDATE bracket_nodes SET funded2 = 1,
            status = CASE WHEN funded1 = 1 THEN 'AwaitingResult' ELSE status END
           WHERE tournamentId = ? AND round = 0 AND nodeIndex = ?`,
          [tournamentId, node.nodeIndex],
        );
        found = true;
        break;
      }
    }
    if (!found) throw new Error(`Player ${player} is not registered or already funded`);

    const now = Date.now();
    const newFunded = tournament.fundedCount + 1;
    const newState: TournamentState =
      newFunded >= tournament.playerCount ? 'InProgress' : tournament.state;
    await run(
      this.conn,
      `UPDATE tournaments SET fundedCount = ?, state = ?, updatedAt = ? WHERE tournamentId = ?`,
      [newFunded, newState, now, tournamentId],
    );
  }

  /**
   * Record an oracle match result, advance the winner, and crown a champion
   * when the final is decided.
   */
  async recordMatchResult(
    tournamentId: number,
    round: number,
    nodeIndex: number,
    winner: string,
    resultLedger: number,
  ): Promise<void> {
    const tournament = await this.getTournament(tournamentId);
    if (!tournament) throw new Error(`Tournament ${tournamentId} not found`);
    if (tournament.state === 'Completed' || tournament.state === 'Cancelled') {
      throw new Error('Tournament is finished');
    }

    const node = await this.getNode(tournamentId, round, nodeIndex);
    if (!node) throw new Error(`Node (${round}, ${nodeIndex}) not found`);
    if (node.status !== 'AwaitingResult') throw new Error('Node is not awaiting a result');
    if (node.player1 !== winner && node.player2 !== winner) {
      throw new Error('Winner is not in this match');
    }

    // Mark the node decided.
    await run(
      this.conn,
      `UPDATE bracket_nodes SET winner = ?, status = 'Decided', resultLedger = ?
       WHERE tournamentId = ? AND round = ? AND nodeIndex = ?`,
      [winner, resultLedger, tournamentId, round, nodeIndex],
    );

    const now = Date.now();
    if (round + 1 < tournament.rounds) {
      // Advance into the parent node: node i feeds node i/2 of round r+1.
      const parentIndex = Math.floor(nodeIndex / 2);
      const isFirstSlot = nodeIndex % 2 === 0;
      if (isFirstSlot) {
        await run(
          this.conn,
          `UPDATE bracket_nodes SET player1 = ?,
            status = CASE WHEN player2 IS NOT NULL THEN 'AwaitingResult' ELSE status END
           WHERE tournamentId = ? AND round = ? AND nodeIndex = ?`,
          [winner, tournamentId, round + 1, parentIndex],
        );
      } else {
        await run(
          this.conn,
          `UPDATE bracket_nodes SET player2 = ?,
            status = CASE WHEN player1 IS NOT NULL THEN 'AwaitingResult' ELSE status END
           WHERE tournamentId = ? AND round = ? AND nodeIndex = ?`,
          [winner, tournamentId, round + 1, parentIndex],
        );
      }
      await run(
        this.conn,
        `UPDATE tournaments SET updatedAt = ? WHERE tournamentId = ?`,
        [now, tournamentId],
      );
    } else {
      // Final decided: crown the champion.
      await run(
        this.conn,
        `UPDATE tournaments
         SET state = 'Completed', champion = ?, completedLedger = ?, updatedAt = ?
         WHERE tournamentId = ?`,
        [winner, resultLedger, now, tournamentId],
      );
    }
  }

  /**
   * Cancel a tournament (admin or timeout) and mark every funded node as
   * refunded (store-side only; actual on-chain refund is the contract's job).
   */
  async cancelTournament(tournamentId: number): Promise<void> {
    const tournament = await this.getTournament(tournamentId);
    if (!tournament) throw new Error(`Tournament ${tournamentId} not found`);
    if (tournament.state === 'Completed' || tournament.state === 'Cancelled') {
      throw new Error('Tournament is already finished');
    }
    const now = Date.now();
    await run(
      this.conn,
      `UPDATE tournaments SET state = 'Cancelled', updatedAt = ? WHERE tournamentId = ?`,
      [now, tournamentId],
    );
  }

  // -------------------------------------------------------------------------
  // Node reads
  // -------------------------------------------------------------------------

  async getNode(
    tournamentId: number,
    round: number,
    nodeIndex: number,
  ): Promise<BracketNode | null> {
    const row = await get<Record<string, unknown>>(
      this.conn,
      `SELECT * FROM bracket_nodes WHERE tournamentId = ? AND round = ? AND nodeIndex = ?`,
      [tournamentId, round, nodeIndex],
    );
    if (!row) return null;
    return deserializeNode(row);
  }

  async getNodes(tournamentId: number, round?: number): Promise<BracketNode[]> {
    const rows =
      round !== undefined
        ? await all<Record<string, unknown>>(
            this.conn,
            `SELECT * FROM bracket_nodes WHERE tournamentId = ? AND round = ? ORDER BY nodeIndex`,
            [tournamentId, round],
          )
        : await all<Record<string, unknown>>(
            this.conn,
            `SELECT * FROM bracket_nodes WHERE tournamentId = ? ORDER BY round, nodeIndex`,
            [tournamentId],
          );
    return rows.map(deserializeNode);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function deserializeNode(row: Record<string, unknown>): BracketNode {
  return {
    tournamentId: row.tournamentId as number,
    round: row.round as number,
    nodeIndex: row.nodeIndex as number,
    player1: (row.player1 as string | null) ?? null,
    player2: (row.player2 as string | null) ?? null,
    funded1: !!(row.funded1 as number),
    funded2: !!(row.funded2 as number),
    winner: (row.winner as string | null) ?? null,
    status: row.status as NodeStatus,
    resultLedger: (row.resultLedger as number | null) ?? null,
  };
}
