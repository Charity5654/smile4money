import express from 'express';
import cors from 'cors';
import healthRouter from './routes/health.js';
import matchRouter from './routes/matches.js';
import validateGameRouter from './routes/validate-game.js';
import feedbackRouter from './routes/feedback.js';
import { tournamentsRouter } from './routes/tournaments.js';

import matchesRouter from './routes/matches';
import submissionsRouter from './routes/submissions';

export const app = express();

app.disable('x-powered-by');
app.use(express.json());
app.use('/health', healthRouter);
app.use('/api/matches', matchRouter);
app.use('/api/validate-game', validateGameRouter);
app.use('/api/feedback', feedbackRouter);
app.use('/api/tournaments', tournamentsRouter);

export default app;
