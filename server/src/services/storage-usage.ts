import { promises as fs } from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

export interface UploadUsage {
  usedBytes: number;
  limitBytes: number;
  usagePct: number;
}

async function directorySizeBytes(directory: string): Promise<number> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  // Parallel walk: the sequential version stat'ed files one by one, so
  // /api/health took ~93ms with 3k upload files (2026-12-10 perf audit).
  const sizes = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return directorySizeBytes(entryPath);
      if (entry.isFile()) {
        const stat = await fs.stat(entryPath).catch(() => null);
        return stat?.size ?? 0;
      }
      return 0;
    }),
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

let cachedUsage: { at: number; usage: UploadUsage } | null = null;
const USAGE_CACHE_MS = 60_000;

/** UPLOAD_DIR usage against the configured volume limit (health + quota job). */
export async function computeUploadUsage(): Promise<UploadUsage> {
  // /api/health is hit by the login page and the platform healthcheck;
  // a 60s cache keeps it off the filesystem walk almost always. Quota
  // alerting tolerates a minute of staleness easily.
  if (cachedUsage != null && Date.now() - cachedUsage.at < USAGE_CACHE_MS) {
    return cachedUsage.usage;
  }
  const usedBytes = await directorySizeBytes(env.uploadDir);
  const limitBytes = env.uploadVolumeLimitMb * 1024 * 1024;
  const usage: UploadUsage = {
    usedBytes,
    limitBytes,
    usagePct: limitBytes === 0 ? 0 : Math.round((usedBytes / limitBytes) * 1000) / 10,
  };
  cachedUsage = { at: Date.now(), usage };
  return usage;
}
