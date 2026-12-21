import { useState } from 'react';
import type { FormEvent } from 'react';

type FeedbackCategory = 'bug' | 'suggestion' | 'other';

interface FeedbackFormProps {
  onClose: () => void;
}

interface FeedbackResponse {
  error?: string;
  issueUrl?: string;
}

const apiBaseUrl =
  (import.meta as { env?: { VITE_API_BASE_URL?: string } }).env?.VITE_API_BASE_URL ?? '';

export function FeedbackForm({ onClose }: FeedbackFormProps) {
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [issueUrl, setIssueUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, message }),
      });
      const data = (await response.json()) as FeedbackResponse;
      if (!response.ok) {
        throw new Error(data.error ?? 'Unable to submit feedback right now');
      }
      setIssueUrl(data.issueUrl ?? null);
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : 'Unable to submit feedback right now',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <section
        aria-labelledby="feedback-title"
        aria-modal="true"
        className="w-full max-w-lg rounded-xl bg-white p-6 text-slate-900 shadow-xl dark:bg-slate-900 dark:text-slate-100"
        role="dialog"
        data-testid="feedback-dialog"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold" id="feedback-title">
              Send feedback
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              Reports are submitted as public GitHub issues. Don’t include sensitive information.
            </p>
          </div>
          <button
            aria-label="Close feedback form"
            className="rounded px-2 py-1 text-xl leading-none hover:bg-slate-100 dark:hover:bg-slate-800"
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </div>

        {issueUrl ? (
          <div role="status" className="space-y-4">
            <p>Thanks! Your feedback has been submitted.</p>
            <div className="flex items-center gap-4">
              <a
                className="text-blue-700 underline dark:text-blue-300"
                href={issueUrl}
                target="_blank"
                rel="noreferrer"
              >
                View your report
              </a>
              <button
                className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 dark:bg-slate-700"
                onClick={onClose}
                type="button"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit}>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="feedback-category">
                Type of feedback
              </label>
              <select
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
                id="feedback-category"
                onChange={(event) => setCategory(event.target.value as FeedbackCategory)}
                value={category}
              >
                <option value="bug">Bug report</option>
                <option value="suggestion">Suggestion</option>
                <option value="other">Other feedback</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="feedback-message">
                What happened or what would you like to see?
              </label>
              <textarea
                className="min-h-32 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
                id="feedback-message"
                maxLength={5000}
                minLength={10}
                onChange={(event) => setMessage(event.target.value)}
                required
                value={message}
              />
              <p className="mt-1 text-right text-xs text-slate-500">{message.length}/5000</p>
            </div>
            {error && (
              <p className="text-sm text-red-700 dark:text-red-300" role="alert">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800"
                onClick={onClose}
                type="button"
              >
                Cancel
              </button>
              <button
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={submitting || message.trim().length < 10}
                type="submit"
              >
                {submitting ? 'Submitting…' : 'Submit feedback'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
