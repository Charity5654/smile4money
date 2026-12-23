/**
 * TournamentDetail page
 *
 * Shows the bracket for a single tournament identified by :tournamentId in the
 * URL. Polls every 10 seconds while the tournament is in progress.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getBracket, type BracketNode, type BracketResponse, type TournamentState } from '../services/tournament';
import { TournamentBracketView } from '../components/TournamentBracketView';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stateLabel(state: TournamentState): string {
  switch (state) {
    case 'Registration': return 'Registration open';
    case 'InProgress': return 'In progress';
    case 'Completed': return 'Completed';
    case 'Cancelled': return 'Cancelled';
  }
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <span className="font-medium text-slate-900 dark:text-slate-100">{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const POLL_INTERVAL_MS = 10_000;

export function TournamentDetail() {
  const { tournamentId } = useParams<{ tournamentId: string }>();
  const id = Number(tournamentId);

  const [data, setData] = useState<BracketResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    if (!Number.isInteger(id) || id <= 0) return;
    try {
      const result = await getBracket(id);
      setData(result);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load bracket');
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Initial load
  useEffect(() => {
    void load();
  }, [load]);

  // Poll while in progress
  useEffect(() => {
    if (!data) return;
    const { state } = data.tournament;
    if (state === 'InProgress' || state === 'Registration') {
      intervalRef.current = setInterval(() => void load(), POLL_INTERVAL_MS);
    }
    return () => {
      if (intervalRef.current !== null) clearInterval(intervalRef.current);
    };
  }, [data?.tournament.state, load]);

  if (!Number.isInteger(id) || id <= 0) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-6">
        <p role="alert" className="text-red-600 dark:text-red-400">
          Invalid tournament ID.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <nav className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        <Link to="/tournaments" className="hover:underline">
          Tournaments
        </Link>{' '}
        / {id}
      </nav>

      {loading && <p className="text-sm text-slate-500 dark:text-slate-400">Loading bracket…</p>}

      {error && (
        <p role="alert" className="mb-4 rounded bg-red-100 p-3 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-300">
          {error}
        </p>
      )}

      {data && (
        <>
          {/* Tournament summary */}
          <div className="mb-6 rounded-lg border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                Tournament #{data.tournament.tournamentId}
              </h1>
              <span
                className={`rounded-full px-3 py-1 text-sm font-semibold ${
                  data.tournament.state === 'Registration'
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                    : data.tournament.state === 'InProgress'
                      ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200'
                      : data.tournament.state === 'Completed'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'
                        : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                }`}
              >
                {stateLabel(data.tournament.state)}
              </span>
            </div>

            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <InfoRow
                label="Players"
                value={`${data.tournament.fundedCount} / ${data.tournament.playerCount} funded`}
              />
              <InfoRow label="Rounds" value={data.tournament.rounds} />
              <InfoRow
                label="Prize pool"
                value={`${(BigInt(data.tournament.entryFee) * BigInt(data.tournament.playerCount)).toLocaleString()} stroops`}
              />
              <InfoRow label="Entry fee" value={`${Number(data.tournament.entryFee).toLocaleString()} stroops`} />
              <InfoRow label="Admin" value={<span className="font-mono">{shortAddr(data.tournament.admin)}</span>} />
              {data.tournament.champion && (
                <InfoRow
                  label="Champion 🏆"
                  value={
                    <span className="font-mono text-emerald-700 dark:text-emerald-300">
                      {shortAddr(data.tournament.champion)}
                    </span>
                  }
                />
              )}
            </div>
          </div>

          {/* Bracket */}
          <section aria-label="Tournament bracket">
            <h2 className="mb-3 text-lg font-semibold text-slate-900 dark:text-slate-100">
              Bracket
            </h2>
            <TournamentBracketView tournament={data.tournament} rounds={data.rounds} />
          </section>

          {/* Participant list */}
          <section aria-label="Participants" className="mt-8">
            <h2 className="mb-3 text-lg font-semibold text-slate-900 dark:text-slate-100">
              Participants
            </h2>
            <ParticipantTable rounds={data.rounds} playerCount={data.tournament.playerCount} />
          </section>
        </>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Participant table
// ---------------------------------------------------------------------------

function ParticipantTable({
  rounds,
  playerCount,
}: {
  rounds: BracketNode[][];
  playerCount: number;
}) {
  // Extract all unique players from round 0.
  const round0 = rounds[0] ?? [];
  const players: Array<{ address: string; seed: number; funded: boolean }> = [];
  for (const node of round0) {
    if (node.player1) {
      players.push({
        address: node.player1,
        seed: players.length + 1,
        funded: node.funded1,
      });
    }
    if (node.player2) {
      players.push({
        address: node.player2,
        seed: players.length + 1,
        funded: node.funded2,
      });
    }
  }

  if (players.length === 0) {
    return (
      <p className="text-sm text-slate-500 dark:text-slate-400">No participants yet.</p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          <tr>
            <th className="px-4 py-2">Seed</th>
            <th className="px-4 py-2">Address</th>
            <th className="px-4 py-2">Deposit</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-700 dark:bg-slate-900">
          {players.map((p) => (
            <tr key={p.address} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <td className="px-4 py-2 font-mono text-slate-500">#{p.seed}</td>
              <td className="px-4 py-2 font-mono" title={p.address}>
                {p.address}
              </td>
              <td className="px-4 py-2">
                {p.funded ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                    Funded
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                    Pending
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
