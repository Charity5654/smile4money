/**
 * Tournament store singleton.
 *
 * Re-exported from store/index.ts so the rest of the app can import from a
 * single place: `import { tournamentStore } from '../store/tournament-index.js'`
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SqliteTournamentStore } from './tournament-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const tournamentStore = new SqliteTournamentStore(
  process.env.TOURNAMENT_DB ??
    path.join(__dirname, '../../data/tournaments.db'),
);

/** Initialize the tournament store's SQLite database. Call once at startup. */
export async function initializeTournamentStore(): Promise<void> {
  await tournamentStore.initialize();
}

export async function closeTournamentStore(): Promise<void> {
  await tournamentStore.close();
}
