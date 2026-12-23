/**
 * TournamentBracketView
 *
 * Renders a single-elimination bracket tree. Each round is displayed as a
 * column of match cards. Nodes are colour-coded by status:
 *   - AwaitingFunding  → grey (not ready)
 *   - AwaitingResult   → yellow (in progress)
 *   - Decided          → green winner / muted loser
 */

import React from 'react';
import type { BracketNode, Tournament } from '../services/tournament';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function shortAddr(addr: string | null | undefined): string {
  if (!addr) return '—';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function statusLabel(status: BracketNode['status']): string {
  switch (status) {
    case 'AwaitingFunding':
      return 'Awaiting deposits';
    case 'AwaitingResult':
      return 'In progress';
    case 'Decided':
      return 'Decided';
  }
}

function statusColor(status: BracketNode['status']): string {
  switch (status) {
    case 'AwaitingFunding':
      return 'border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-800';
    case 'AwaitingResult':
      return 'border-yellow-400 bg-yellow-50 dark:border-yellow-500 dark:bg-yellow-900/20';
    case 'Decided':
      return 'border-emerald-400 bg-emerald-50 dark:border-emerald-500 dark:bg-emerald-900/20';
  }
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

interface NodeCardProps {
  node: BracketNode;
  round: number;
  totalRounds: number;
}

function NodeCard({ node, round, totalRounds }: NodeCardProps) {
  const isFinal = round === totalRounds - 1;
  return (
    <div
      className={`rounded-lg border-2 p-3 text-sm shadow-sm transition-colors ${statusColor(node.status)}`}
      aria-label={`Round ${round + 1}, match ${node.nodeIndex + 1}: ${statusLabel(node.status)}`}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {isFinal ? 'Final' : `R${round + 1} · M${node.nodeIndex + 1}`}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            node.status === 'AwaitingFunding'
              ? 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              : node.status === 'AwaitingResult'
                ? 'bg-yellow-200 text-yellow-800 dark:bg-yellow-700 dark:text-yellow-100'
                : 'bg-emerald-200 text-emerald-800 dark:bg-emerald-700 dark:text-emerald-100'
          }`}
        >
          {statusLabel(node.status)}
        </span>
      </div>

      <PlayerRow
        player={node.player1}
        funded={node.funded1}
        isWinner={node.status === 'Decided' && node.winner === node.player1}
        isLoser={node.status === 'Decided' && node.winner !== null && node.winner !== node.player1}
      />
      <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
      <PlayerRow
        player={node.player2}
        funded={node.funded2}
        isWinner={node.status === 'Decided' && node.winner === node.player2}
        isLoser={node.status === 'Decided' && node.winner !== null && node.winner !== node.player2}
      />
    </div>
  );
}

interface PlayerRowProps {
  player: string | null;
  funded: boolean;
  isWinner: boolean;
  isLoser: boolean;
}

function PlayerRow({ player, funded, isWinner, isLoser }: PlayerRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded px-1 py-0.5 ${
        isWinner
          ? 'font-semibold text-emerald-700 dark:text-emerald-300'
          : isLoser
            ? 'text-slate-400 line-through dark:text-slate-500'
            : 'text-slate-700 dark:text-slate-200'
      }`}
    >
      <span className="font-mono text-xs" title={player ?? undefined}>
        {shortAddr(player)}
      </span>
      <span
        className={`h-2 w-2 rounded-full ${
          !player
            ? 'bg-slate-200 dark:bg-slate-600'
            : funded
              ? 'bg-emerald-400'
              : 'bg-amber-400'
        }`}
        title={!player ? 'TBD' : funded ? 'Funded' : 'Not funded'}
        aria-label={!player ? 'TBD' : funded ? 'Funded' : 'Not funded'}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export interface TournamentBracketViewProps {
  tournament: Tournament;
  /** rounds[r] is the ordered list of BracketNode for round r. */
  rounds: BracketNode[][];
}

export function TournamentBracketView({ tournament, rounds }: TournamentBracketViewProps) {
  if (rounds.length === 0) {
    return (
      <p className="text-sm text-slate-500 dark:text-slate-400">
        No bracket data available.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <div
        className="flex gap-8 pb-4"
        style={{ minWidth: `${rounds.length * 220}px` }}
      >
        {rounds.map((nodes, r) => (
          <div key={r} className="flex flex-col gap-4">
            <h3 className="text-center text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
              {r === tournament.rounds - 1 ? 'Final' : `Round ${r + 1}`}
            </h3>
            {nodes.map((node) => (
              <NodeCard
                key={`${node.round}-${node.nodeIndex}`}
                node={node}
                round={r}
                totalRounds={tournament.rounds}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
