/**
 * CreateTournament page
 *
 * Form for creating a new single-elimination tournament bracket.
 * Collects admin address, token, entry fee, and a list of player addresses
 * (must be a power of two).
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createTournament } from '../services/tournament';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isPowerOfTwo(n: number): boolean {
  return n >= 2 && (n & (n - 1)) === 0;
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function CreateTournament() {
  const navigate = useNavigate();

  const [admin, setAdmin] = useState('');
  const [token, setToken] = useState('');
  const [entryFee, setEntryFee] = useState('');
  const [playerInput, setPlayerInput] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Derive players array from textarea (one address per line).
  const players = playerInput
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const playerCountValid = players.length >= 2 && isPowerOfTwo(players.length);
  const duplicates = new Set(players).size !== players.length;

  function validate(): string | null {
    if (!admin.trim()) return 'Admin address is required.';
    if (!token.trim()) return 'Token address is required.';
    if (!/^\d+$/.test(entryFee) || entryFee === '0') return 'Entry fee must be a positive integer (in stroops).';
    if (players.length < 2) return 'At least 2 player addresses required.';
    if (!isPowerOfTwo(players.length)) return `Player count must be a power of two. Got ${players.length}.`;
    if (players.length > 64) return 'Maximum 64 players.';
    if (duplicates) return 'Duplicate player addresses are not allowed.';
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const err = validate();
    if (err) { setErrorMsg(err); return; }

    setStatus('submitting');
    setErrorMsg(null);
    try {
      const { tournamentId } = await createTournament({
        admin: admin.trim(),
        token: token.trim(),
        entryFee,
        players,
      });
      setStatus('success');
      navigate(`/tournaments/${tournamentId}`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to create tournament');
      setStatus('error');
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-6">
      <h1 className="mb-6 text-2xl font-bold text-slate-900 dark:text-slate-100">
        Create tournament
      </h1>

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {/* Admin */}
        <Field label="Admin address" htmlFor="admin" hint="Stellar address of the tournament administrator.">
          <input
            id="admin"
            type="text"
            value={admin}
            onChange={(e) => setAdmin(e.target.value)}
            placeholder="GABC…"
            className={inputCls}
            disabled={status === 'submitting'}
          />
        </Field>

        {/* Token */}
        <Field label="Token contract address" htmlFor="token" hint="SEP-41 token used for entry fees and the prize pool.">
          <input
            id="token"
            type="text"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="CABC…"
            className={inputCls}
            disabled={status === 'submitting'}
          />
        </Field>

        {/* Entry fee */}
        <Field label="Entry fee (stroops)" htmlFor="entryFee" hint="Amount each player must deposit.">
          <input
            id="entryFee"
            type="text"
            inputMode="numeric"
            value={entryFee}
            onChange={(e) => setEntryFee(e.target.value.replace(/\D/g, ''))}
            placeholder="1000000"
            className={inputCls}
            disabled={status === 'submitting'}
          />
        </Field>

        {/* Players */}
        <Field
          label={`Player addresses (${players.length})`}
          htmlFor="players"
          hint={
            playerCountValid
              ? `✓ ${players.length} players — ${Math.log2(players.length)} round${Math.log2(players.length) !== 1 ? 's' : ''}`
              : `Enter a power-of-two number of addresses (2, 4, 8, 16, 32 or 64), one per line.`
          }
          hintColor={playerCountValid && !duplicates ? 'text-emerald-600' : 'text-amber-600'}
        >
          <textarea
            id="players"
            value={playerInput}
            onChange={(e) => setPlayerInput(e.target.value)}
            rows={6}
            placeholder={'GABC…\nGDEF…\nGGHI…\nGJKL…'}
            className={`${inputCls} resize-y font-mono text-xs`}
            disabled={status === 'submitting'}
          />
        </Field>

        {duplicates && (
          <p className="text-sm text-red-600 dark:text-red-400">
            Duplicate addresses detected.
          </p>
        )}

        {/* Prize pool preview */}
        {playerCountValid && /^\d+$/.test(entryFee) && entryFee !== '0' && (
          <div className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300">
            Prize pool:{' '}
            <strong>
              {(BigInt(entryFee) * BigInt(players.length)).toLocaleString()} stroops
            </strong>{' '}
            (winner takes all)
          </div>
        )}

        {/* Errors */}
        {errorMsg && (
          <p role="alert" className="rounded bg-red-100 p-3 text-sm text-red-700 dark:bg-red-900/40 dark:text-red-300">
            {errorMsg}
          </p>
        )}

        <button
          type="submit"
          disabled={status === 'submitting'}
          className="w-full rounded bg-indigo-600 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {status === 'submitting' ? 'Creating…' : 'Create tournament'}
        </button>
      </form>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Field wrapper
// ---------------------------------------------------------------------------

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';

function Field({
  label,
  htmlFor,
  hint,
  hintColor = 'text-slate-500',
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  hintColor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </label>
      {children}
      {hint && <p className={`text-xs ${hintColor} dark:opacity-90`}>{hint}</p>}
    </div>
  );
}
