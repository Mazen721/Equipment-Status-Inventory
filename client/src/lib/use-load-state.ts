import { useCallback, useRef, useState } from 'react';

// Tracks a page's data-loading lifecycle so empty states never render
// before the first fetch resolves (the live-site bug: «لا توجد بيانات»
// flashed for seconds, then data appeared).
//
// - `initialLoading` is true until the first wrapped load settles
//   (success OR failure — an error state must replace the skeleton,
//   not hide behind it forever). Render a skeleton while it is true.
// - `refreshing` is true while a later load runs; previous data stays
//   on screen, so only a subtle updating indicator is needed.
//
// Wrap the page's load function body: `await run(async () => { ... })`
// or wrap the call site: `void run(load)`.
export function useLoadState() {
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [inFlight, setInFlight] = useState(0);
  const settledOnceRef = useRef(false);

  const run = useCallback(async <T>(load: () => Promise<T>): Promise<T> => {
    setInFlight((count) => count + 1);
    try {
      return await load();
    } finally {
      setInFlight((count) => Math.max(0, count - 1));
      if (!settledOnceRef.current) {
        settledOnceRef.current = true;
        setHasLoadedOnce(true);
      }
    }
  }, []);

  return {
    /** True until the first load settles — show skeletons, never empty states. */
    initialLoading: !hasLoadedOnce,
    /** True while a subsequent load runs — keep data, show a subtle indicator. */
    refreshing: hasLoadedOnce && inFlight > 0,
    run,
  };
}
