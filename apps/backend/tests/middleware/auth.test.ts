import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { requireAuth } from '../../src/middleware/auth.js';

describe('authentication failure logging', () => {
  let logLines: string[];

  beforeEach(() => {
    logLines = [];
    vi.spyOn(console, 'log').mockImplementation((line) => {
      logLines.push(String(line));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createApp() {
    const app = express();
    app.set('trust proxy', true);
    app.get('/private', requireAuth, (_req, res) => res.sendStatus(204));
    return app;
  }

  it('logs missing credentials with a safe reason and status', async () => {
    const response = await request(createApp())
      .get('/private')
      .set('X-Forwarded-For', '198.51.100.10');

    expect(response.status).toBe(401);
    expect(logLines.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({
        message: 'auth_failure',
        auth_failure_reason: 'missing_header',
        status: 401,
      }),
    );
  });

  it('logs invalid signatures without logging the bearer token', async () => {
    const token = jwt.sign({ address: 'G123' }, 'not-the-configured-secret');
    const response = await request(createApp())
      .get('/private')
      .set('X-Forwarded-For', '198.51.100.11')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(401);
    expect(logLines.join('\n')).not.toContain(token);
    expect(logLines.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({
        message: 'auth_failure',
        auth_failure_reason: 'invalid_signature',
        status: 401,
      }),
    );
  });

  it('emits a rate event at five failures in the five-minute window', async () => {
    const app = createApp();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app)
        .get('/private')
        .set('X-Forwarded-For', '198.51.100.12');
      expect(response.status).toBe(401);
    }

    const entries = logLines.map((line) => JSON.parse(line));
    expect(entries.filter((entry) => entry.message === 'auth_failure')).toHaveLength(5);
    expect(entries).toContainEqual(
      expect.objectContaining({
        message: 'auth_failure_rate_exceeded',
        count: 5,
      }),
    );
    expect(logLines.join('\n')).not.toContain('198.51.100.12');
  });
});
