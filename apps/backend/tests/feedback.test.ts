import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import feedbackRouter from '../src/routes/feedback.js';

describe('POST /api/feedback', () => {
  let app: express.Express;

  beforeEach(() => {
    vi.stubEnv('FEEDBACK_GITHUB_TOKEN', 'test-token');
    vi.stubEnv('FEEDBACK_GITHUB_REPOSITORY', 'owner/repo');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({
          html_url: 'https://github.com/owner/repo/issues/1',
        }),
      }),
    );
    app = express();
    app.use(express.json());
    app.use('/api/feedback', feedbackRouter);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('creates a GitHub issue from valid feedback', async () => {
    const response = await request(app).post('/api/feedback').send({
      category: 'bug',
      message: 'The page fails to load after connecting.',
    });

    expect(response.status).toBe(201);
    expect(response.body.issueUrl).toBe(
      'https://github.com/owner/repo/issues/1',
    );
    expect(fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/owner/repo/issues',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
        }),
        body: expect.stringContaining(
          'The page fails to load after connecting.',
        ),
      }),
    );
  });

  it('rejects invalid categories and short feedback', async () => {
    const invalidCategory = await request(app)
      .post('/api/feedback')
      .send({ category: 'invalid', message: 'This message is long enough.' });
    const shortMessage = await request(app)
      .post('/api/feedback')
      .send({ category: 'bug', message: 'Too short' });
    const longMessage = await request(app)
      .post('/api/feedback')
      .send({ category: 'bug', message: 'a'.repeat(5001) });

    expect(invalidCategory.status).toBe(400);
    expect(shortMessage.status).toBe(400);
    expect(longMessage.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns 503 when GitHub feedback is not configured', async () => {
    vi.stubEnv('FEEDBACK_GITHUB_TOKEN', '');

    const response = await request(app)
      .post('/api/feedback')
      .send({ category: 'other', message: 'I have a suggestion for the app.' });

    expect(response.status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports GitHub failures without claiming feedback was submitted', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 403 } as Response);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await request(app).post('/api/feedback').send({
      category: 'suggestion',
      message: 'Please add another network option.',
    });

    expect(response.status).toBe(502);
    expect(response.body.error).toBe('Unable to submit feedback right now');
    expect(errorSpy).toHaveBeenCalled();
  });
});
