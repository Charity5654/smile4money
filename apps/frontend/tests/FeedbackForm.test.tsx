import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FeedbackForm } from '../src/components/FeedbackForm';

describe('FeedbackForm', () => {
  it('submits a report and shows the created issue', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ issueUrl: 'https://github.com/owner/repo/issues/1' }),
      }),
    );
    const onClose = vi.fn();
    render(<FeedbackForm onClose={onClose} />);

    fireEvent.change(screen.getByLabelText('What happened or what would you like to see?'), {
      target: { value: 'The app displays an error after wallet connection.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit feedback' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Thanks! Your feedback has been submitted.',
    );
    expect(screen.getByRole('link', { name: 'View your report' })).toHaveAttribute(
      'href',
      'https://github.com/owner/repo/issues/1',
    );
    expect(fetch).toHaveBeenCalledWith(
      '/api/feedback',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          category: 'bug',
          message: 'The app displays an error after wallet connection.',
        }),
      }),
    );
  });

  it('shows an error when the API rejects feedback', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: 'Feedback submission is not configured' }),
      }),
    );
    render(<FeedbackForm onClose={() => {}} />);

    fireEvent.change(screen.getByLabelText('What happened or what would you like to see?'), {
      target: { value: 'I would like to suggest a new feature.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit feedback' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Feedback submission is not configured');
    });
  });
});
