import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

// Load server/.env when present (local dev); deployed environments inject
// variables directly, so a missing file is not an error.
const serverEnvFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
if (existsSync(serverEnvFile)) {
  process.loadEnvFile(serverEnvFile);
}

const { createApp } = await import('./app.js');
const { connectWithReadinessLoop } = await import('./config/db.js');
const { env } = await import('./config/env.js');
const { startScheduler, stopScheduler } = await import('./jobs/scheduler.js');

await connectWithReadinessLoop(env.mongodbUri);
console.log('[server] MongoDB connected and ping-verified');

const app = createApp();
const server = app.listen(env.port, () => {
  console.log(`[server] API listening on port ${env.port}`);
  startScheduler();
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[server] ${signal} received — shutting down gracefully`);
  stopScheduler();
  server.close(() => {
    void mongoose.disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
