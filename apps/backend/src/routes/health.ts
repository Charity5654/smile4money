import { Router } from 'express';
import { runHealthCheck } from '../services/health-service.js';
import { oracleSubmitStatus } from '../services/oracle-submit-breaker.js';
import {
  ErrorCode,
  errorEnvelope,
  userFacingErrorMessage,
} from '../errors/errorResponse.js';

const router = Router();
const startTime = Date.now();

router.get('/', async (req, res) => {
  const uptimeSeconds = Math.floor((Date.now() - startTime) / 1000);
  const version =
    process.env.BACKEND_VERSION ?? process.env.npm_package_version ?? 'unknown';

  const result = await runHealthCheck({
    includeLimiters: process.env.HEALTH_INCLUDE_LIMITERS === 'true',
    includeSettlement: process.env.HEALTH_INCLUDE_SETTLEMENT === 'true',
    includeQueue: process.env.HEALTH_INCLUDE_QUEUE === 'true',
    includeDatabase: process.env.HEALTH_INCLUDE_DATABASE === 'true',
    includeProviders: process.env.HEALTH_INCLUDE_PROVIDERS === 'true',
    uptimeSeconds,
    version,
  });

  // #2523: the oracle is unavailable while its submission circuit is open
  // (#2527); report it so uptime monitors page before matches start failing.
  const oracle = oracleSubmitStatus();

  if (!result.ok || !oracle.available) {
    const { error, ...details } = result.ok
      ? { ...result.payload, status: 'degraded', error: 'oracle: submission circuit open' }
      : result.payload;
    return res.status(503).json(
      errorEnvelope(
        ErrorCode.SERVICE_UNAVAILABLE,
        userFacingErrorMessage(503),
        {
          details: { ...details, oracle, healthError: error },
        },
      ),
    );
  }

  return res.status(200).json({ ...result.payload, oracle });
});

export default router;