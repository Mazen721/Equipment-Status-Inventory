import { promises as fs } from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

export interface UploadUsage {
  usedBytes: number;
  limitBytes: number;
  usagePct: number;
}

async function directorySizeBytes(directory: string): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      total += await directorySizeBytes(entryPath);
    } else if (entry.isFile()) {
      const stat = await fs.stat(entryPath).catch(() => null);
      total += stat?.size ?? 0;
    }
  }
  return total;
}

/** UPLOAD_DIR usage against the configured volume limit (health + quota job). */
export async function computeUploadUsage(): Promise<UploadUsage> {
  const usedBytes = await directorySizeBytes(env.uploadDir);
  const limitBytes = env.uploadVolumeLimitMb * 1024 * 1024;
  return {
    usedBytes,
    limitBytes,
    usagePct: limitBytes === 0 ? 0 : Math.round((usedBytes / limitBytes) * 1000) / 10,
  };
}
