// In-process serialization for operations that must not interleave on the
// same logical key (a clientOperationId, an obstacle-code allocation year).
// The database unique indexes remain the cross-process backstop; this guard is
// what makes same-instance races deterministic instead of surfacing E11000.
//
// Callers own one Map per logical lock domain, so unrelated operations never
// block each other.
export function withKeyedLock<T>(
  locks: Map<string, Promise<void>>,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stored = previous.then(() => gate);
  locks.set(key, stored);
  return previous.then(task).finally(() => {
    release();
    if (locks.get(key) === stored) locks.delete(key);
  });
}
