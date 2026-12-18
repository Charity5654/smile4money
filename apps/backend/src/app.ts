import express from 'express';
import cors from 'cors';
import healthRouter from './routes/health.js';
import matchRouter from './routes/matches.js';
import validateGameRouter from './routes/validate-game.js';
import oracleRouter from './routes/oracle.js';
import { RateLimitStore, createRateLimitMiddleware } from './middleware/rate-limit.js';

/**
 * Parse the ALLOWED_ORIGINS environment variable into an array of origin strings.
 * Accepts a comma-separated list, e.g. "https://app.example.com,https://staging.example.com".
 * Falls back to the frontend URL in production or localhost in development.
 */
function getAllowedOrigins(): string[] {
  if (process.env.ALLOWED_ORIGINS) {
    return process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  }
  if (process.env.FRONTEND_URL) {
    return [process.env.FRONTEND_URL];
  }
  // Development fallback — not used when ALLOWED_ORIGINS is set in production
  return ['http://localhost:5173'];
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getTrustProxyConfig(): false | number | string {
  const value = process.env.TRUST_PROXY?.trim();
  if (!value || value.toLowerCase() === 'false') {
    return false;
  }
  if (/^\d+$/.test(value)) {
    return Number(value);
  }
  // Express supports named proxies (loopback/linklocal/uniquelocal) and
  // comma-separated IP/CIDR values. Configure only the known edge proxy.
  return value;
}

export const app = express();
app.set('trust proxy', getTrustProxyConfig());

export const apiRateLimitStore = new RateLimitStore(
  positiveInteger(process.env.API_RATE_LIMIT_CAPACITY, 300),
  positiveInteger(process.env.API_RATE_LIMIT_PERIOD_MS, 60_000),
  positiveInteger(process.env.API_RATE_LIMIT_REFILL, 300),
);

// Apply a per-client limit before CORS, parsing, routing, or upstream work.
app.use(createRateLimitMiddleware(apiRateLimitStore, {
  message: 'Too many requests',
}));

app.use(
  cors({
    origin: (origin, callback) => {
      const allowed = getAllowedOrigins();
      // Allow server-to-server requests (no Origin header) and listed origins
      if (!origin || allowed.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS: origin '${origin}' is not allowed`));
      }
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
);

app.use(express.json({ limit: process.env.API_JSON_BODY_LIMIT || '64kb' }));
app.use('/health', healthRouter);
app.use('/api/matches', matchRouter);
app.use('/api/validate-game', validateGameRouter);
app.use('/api/oracle', oracleRouter);

app.use((error: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'payload_too_large',
      message: 'Request body exceeds the configured size limit',
    });
  }
  return next(error);
});

export default app;
