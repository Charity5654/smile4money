/**
 * Tournaments page
 *
 * Shows a list of tournaments and lets users navigate to individual bracket
 * views. Linked from the main navigation at /tournaments.
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listTournaments, type Tournament, type TournamentState } from '../services/tournament';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stateBadge(state: TournamentState) {
  const base = 'rounded-full px-2 py-0.5 text-xs font-semibold';
  switch (state) {
    case 'Registration':
      return <span className={`${base} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`}>Registration</span>;
    case 'InProgress':
      return <span className={`${base} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`}>In Progress</span>;
    case 'Completed':
      return <span className={`${base} bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200`}>Completed</span>;
    case 'Cancelled':
      return <span className={`${base} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`}>Cancelled</span>;
  }
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Row component
// ---------------------------------------------------------------------------

function TournamentRow({ t }: { t: Tournament }) {
  const prize = BigInt(t.entryFee) * BigInt(t.playerCount);
  return (
    <tr className="border-b border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50">
      <td className="px-4 py-3 font-mono text-sm">{t.tournamentId}</td>
      <td className="px-4 py-3">{stateBadge(t.state)}</td>
      <td className="px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
        {t.playerCount} players · {t.rounds} round{t.rounds !== 1 ? 's' : ''}
      </td>
      <td className="px-4 py-3 text-right font-mono text-sm">
        {prize.toLocaleString()} stroops
      </td>
      <td className="px-4 py-3 text-sm text-slate-500 dark:text-slate-400">
        {shortAddr(t.admin)}
      </td>
      {t.champion ? (
        <td className="px-4 py-3 font-mono text-sm text-emerald-700 dark:text-emerald-300">
          🏆 {shortAddr(t.champion)}
        </td>
      ) : (
        <td className="px-4 py-3 text-sm text-slate-400 dark:text-slate-500">—</td>
      )}
      <td className="px-4 py-3">
        <Link
          to={`/tournaments/${t.tournamentId}`}
          className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700"
        >
          View bracket
        </Link>
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const STATE_FILTERS: Array<{ label: string; value: TournamentState | '' }> = [
  { label: 'All', value: '' },
  { label: 'Registration', value: 'Registration' },
  { label: 'In Progress', value: 'InProgress' },
  { label: 'Completed', value: 'Completed' },
  { label: 'Cancelled', value: 'Cancelled' },
];

export function Tournaments() {
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stateFilter, setStateFilter] = useState<TournamentState | ''>('');
  const [offset, setOffset] = useState(0);
  const limit = 20;

  useEffect(() => {
    setLoading(true);
    setError(null);
    listTournaments({ state: stateFilter || undefined, limit, offset })
      .then(({ tournaments: ts }) => setTournaments(ts))
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load tournaments'))
      .finally(() => setLoading(false));
  }, [stateFilter, offset]);

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Tournaments</h1>
        <Link
          to="/tournaments/new"
          className="rounded bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          + Create tournament
        </Link>
      </div>

      {/* State filter */}
      <div className="mb-4 flex flex-wrap gap-2">
        {STATE_FILTERS.map(({ label, value }) => (
          <button
            key={value}
            type="button"
            onClick={() => { setStateFilter(value as TournamentState | ''); setOffset(0); }}
            className={`rounded-full border px-3 py-1 text-sm font-medium transition-colors ${
              stateFilter === value
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded bg-red-100 p-3 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-300">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Loading tournaments…</p>
      ) : tournaments.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          No tournaments found.{' '}
          <Link to="/tournaments/new" className="text-indigo-600 underline dark:text-indigo-400">
            Create one
          </Link>
          .
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">State</th>
                <th className="px-4 py-3">Field</th>
                <th className="px-4 py-3 text-right">Prize pool</th>
                <th className="px-4 py-3">Admin</th>
                <th className="px-4 py-3">Champion</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-700 dark:bg-slate-900">
              {tournaments.map((t) => (
                <TournamentRow key={t.tournamentId} t={t} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {!loading && (tournaments.length === limit || offset > 0) && (
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
            className="rounded border px-3 py-1 text-sm disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={tournaments.length < limit}
            onClick={() => setOffset(offset + limit)}
            className="rounded border px-3 py-1 text-sm disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </main>
  );
}
