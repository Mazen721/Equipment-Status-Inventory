// MongoDB duplicate-key (E11000) helpers shared by the idempotency and
// obstacle-code engines. Mongoose hides the driver error shape, so inspect the
// stable `code` field plus `keyPattern`/`keyValue`/message rather than the
// driver class (which differs between versions).
interface DuplicateKeyErrorLike {
  code: number;
  keyPattern?: Record<string, unknown>;
  keyValue?: Record<string, unknown>;
  message?: string;
}

export function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === 11000
  );
}

export function isDuplicateKeyOn(err: unknown, field: string): boolean {
  if (!isDuplicateKeyError(err)) return false;
  const duplicate = err as DuplicateKeyErrorLike;
  if (duplicate.keyPattern != null && field in duplicate.keyPattern) return true;
  if (duplicate.keyValue != null && field in duplicate.keyValue) return true;
  return typeof duplicate.message === 'string' && duplicate.message.includes(`${field}_1`);
}
