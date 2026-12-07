import { Router } from 'express';
import { requireAuth, requirePasswordChanged } from '../middleware/auth.js';
import { buildDashboardOverview } from '../services/dashboard.service.js';

export const dashboardRouter = Router();

// Executive Dashboard payload (contracts/rest-api.md §5): read-only for all
// three roles — `executive` included by design (FR-002/FR-022).
dashboardRouter.get('/overview', requireAuth, requirePasswordChanged, async (_req, res, next) => {
  try {
    res.json(await buildDashboardOverview());
  } catch (err) {
    next(err);
  }
});
