import express from 'express';

import matchesRouter from './routes/matches';
import submissionsRouter from './routes/submissions';

export const app = express();

app.disable('x-powered-by');
app.use(express.json());

// Versioned API (v1)
app.use('/api/v1/matches', matchesRouter);
app.use('/api/v1/matches', submissionsRouter);
app.use('/api/v1/submissions', submissionsRouter);
app.use('/api/v1/export/matches', matchesRouter);

// Legacy unversioned routes, kept as deprecated aliases.
// They add a Deprecation header and forward to the v1 handlers.
const deprecated = (target: string) => {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('Deprecation', 'true');
    res.setHeader('Sunset', 'Wed, 31 Dec 2025 23:59:59 GMT');
    res.setHeader('Link', `</api/v1${req.path}>; rel="successor-version"`);
    req.url = target + req.url;
    next();
  };
};

app.use('/api/matches', deprecated('/api/v1/matches'), matchesRouter);
app.use('/api/matches', deprecated('/api/v1/matches'), submissionsRouter);
app.use('/api/submissions', deprecated('/api/v1/submissions'), submissionsRouter);
app.use('/api/export/matches', deprecated('/api/v1/export/matches'), matchesRouter);

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// WebSocket upgrade path for live match updates.
// The actual WebSocket server is attached to the HTTP server; this route
// documents the upgrade endpoint and rejects non-upgrade requests.
app.get('/ws/matches', (_req, res) => {
  res.status(426).json({
    error: 'Upgrade Required',
    message: 'Connect via WebSocket to receive live match updates.',
    endpoint: '/ws/matches',
  });
});

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export default app;