import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { apiNotFoundHandler, errorHandler } from './middleware/error-handler.js';
import { auditRouter } from './routes/audit.routes.js';
import { buildingsRouter } from './routes/buildings.routes.js';
import { spacesRouter } from './routes/spaces.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { dashboardRouter } from './routes/dashboard.routes.js';
import { dcReadinessRouter } from './routes/dc-readiness.routes.js';
import { documentsRouter } from './routes/documents.routes.js';
import { equipmentRouter } from './routes/equipment.routes.js';
import { filesRouter } from './routes/files.routes.js';
import { floorPlansRouter } from './routes/floor-plans.routes.js';
import { handoverPlansRouter } from './routes/handover-plans.routes.js';
import { handoverPointsRouter } from './routes/handover-points.routes.js';
import { inspectionsRouter } from './routes/inspections.routes.js';
import { notificationsRouter } from './routes/notifications.routes.js';
import { obstaclesRouter } from './routes/obstacles.routes.js';
import { readinessRouter } from './routes/readiness.routes.js';
import { reportsRouter } from './routes/reports.routes.js';
import { systemsRouter } from './routes/systems.routes.js';
import { usersRouter } from './routes/users.routes.js';
import { vendorsRouter } from './routes/vendors.routes.js';
import { computeUploadUsage } from './services/storage-usage.js';

// CORS (research §3): only the explicit CLIENT_URL, localhost in dev, and —
// strictly when ALLOW_VERCEL_PREVIEWS=true — preview hosts of THIS project
// slug. Bare *.vercel.app matching is forbidden.
function isAllowedOrigin(origin: string): boolean {
  if (origin === env.clientUrl) return true;
  if (!env.isProduction && origin === 'http://localhost:5173') return true;
  if (env.allowVercelPreviews) {
    const previewPattern = new RegExp(
      `^https://${env.vercelProjectSlug}(-[a-z0-9-]+)?\\.vercel\\.app$`,
    );
    return previewPattern.test(origin);
  }
  return false;
}

export function createApp(): Express {
  const app = express();
  app.use(helmet());
  app.use(compression());
  app.use(
    cors({
      // Cache preflights for a day (browsers cap lower): the Authorization
      // header makes every API call preflighted, and without max-age the
      // browser re-runs OPTIONS before nearly every request — an extra
      // Egypt→Railway round trip per call on the live site.
      maxAge: 86_400,
      origin: (origin, callback) => {
        // Non-browser callers (health probes, curl) send no Origin header.
        callback(null, origin == null || isAllowedOrigin(origin));
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    const usage = await computeUploadUsage();
    res.json({
      status: 'ok',
      db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      uploadVolumeUsagePct: usage.usagePct,
      // Public showcase flag: the login page renders its demo-login buttons
      // only when the server was started with ENABLE_DEMO_LOGIN=true.
      demoLoginEnabled: env.enableDemoLogin,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/vendors', vendorsRouter);
  app.use('/api/buildings', buildingsRouter);
  app.use('/api/spaces', spacesRouter);
  app.use('/api/systems', systemsRouter);
  app.use('/api/dc-readiness', dcReadinessRouter);
  app.use('/api/equipment', equipmentRouter);
  app.use('/api/floor-plans', floorPlansRouter);
  app.use('/api/handover-plans', handoverPlansRouter);
  app.use('/api/handover-points', handoverPointsRouter);
  app.use('/api/inspections', inspectionsRouter);
  app.use('/api/obstacles', obstaclesRouter);
  app.use('/api/readiness', readinessRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/files', filesRouter);
  app.use('/api', apiNotFoundHandler);
  app.use(errorHandler);
  return app;
}
