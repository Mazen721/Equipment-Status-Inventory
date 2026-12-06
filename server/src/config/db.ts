import mongoose from 'mongoose';

export async function connectToDatabase(uri: string): Promise<void> {
  await mongoose.connect(uri);
}

export async function disconnectFromDatabase(): Promise<void> {
  await mongoose.disconnect();
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

/**
 * MongoDB readiness loop (contracts §3.2): retry connect + ping with
 * exponential backoff for up to `timeoutMs` so the API only starts listening
 * once MongoDB actually answers.
 */
export async function connectWithReadinessLoop(
  uri: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let delayMs = 500;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      await connectToDatabase(uri);
      await mongoose.connection.db?.admin().ping();
      return;
    } catch (err) {
      lastError = err;
      await mongoose.disconnect().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      delayMs = Math.min(delayMs * 2, 5_000);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('MongoDB did not become ready before the timeout');
}
