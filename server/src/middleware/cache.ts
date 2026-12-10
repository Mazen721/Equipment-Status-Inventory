import type { NextFunction, Request, Response } from 'express';

/**
 * Short private HTTP cache for reference-data list endpoints (buildings,
 * systems, vendors, user directory). The client already session-caches
 * these; the header additionally lets a full page reload reuse them for
 * 30s instead of paying a cross-origin round trip each. `private` because
 * responses are authenticated; mutations are visible after at most 30s
 * on reload (the in-session cache invalidates immediately as before).
 */
export function referenceDataCache(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'private, max-age=30');
  next();
}
