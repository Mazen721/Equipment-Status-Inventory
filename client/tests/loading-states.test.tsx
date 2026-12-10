import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TableSkeleton, UpdatingIndicator } from '../src/components/ui/LoadingSkeleton.js';
import {
  clearReferenceData,
  getBuildings,
  getVendors,
  invalidateReferenceData,
} from '../src/lib/reference-data.js';
import { useLoadState } from '../src/lib/use-load-state.js';

describe('useLoadState', () => {
  it('is initialLoading until the first load settles, so empty states stay hidden', async () => {
    const { result } = renderHook(() => useLoadState());
    expect(result.current.initialLoading).toBe(true);
    expect(result.current.refreshing).toBe(false);

    let resolveLoad: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    let runPromise: Promise<void> = Promise.resolve();
    act(() => {
      runPromise = result.current.run(() => pending);
    });
    // Still loading while in flight — a page must show its skeleton here,
    // never «لا توجد بيانات».
    expect(result.current.initialLoading).toBe(true);

    await act(async () => {
      resolveLoad();
      await runPromise;
    });
    expect(result.current.initialLoading).toBe(false);
    expect(result.current.refreshing).toBe(false);
  });

  it('ends initialLoading on failure so the error state replaces the skeleton', async () => {
    const { result } = renderHook(() => useLoadState());
    await act(async () => {
      await expect(
        result.current.run(() => Promise.reject(new Error('network'))),
      ).rejects.toThrow('network');
    });
    expect(result.current.initialLoading).toBe(false);
  });

  it('reports refreshing only for loads after the first', async () => {
    const { result } = renderHook(() => useLoadState());
    await act(async () => {
      await result.current.run(() => Promise.resolve());
    });
    let resolveLoad: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    let runPromise: Promise<void> = Promise.resolve();
    act(() => {
      runPromise = result.current.run(() => pending);
    });
    expect(result.current.initialLoading).toBe(false);
    expect(result.current.refreshing).toBe(true);
    await act(async () => {
      resolveLoad();
      await runPromise;
    });
    expect(result.current.refreshing).toBe(false);
  });
});

describe('LoadingSkeleton', () => {
  it('renders an accessible Arabic loading status, not an empty message', () => {
    render(<TableSkeleton />);
    expect(screen.getByRole('status').getAttribute('aria-label')).toContain('جارٍ تحميل');
    expect(screen.queryByText(/لا توجد/)).toBeNull();
  });

  it('UpdatingIndicator is hidden unless refreshing', () => {
    const { rerender } = render(<UpdatingIndicator visible={false} />);
    expect(screen.queryByText('جارٍ التحديث…')).toBeNull();
    rerender(<UpdatingIndicator visible />);
    expect(screen.getByText('جارٍ التحديث…')).toBeTruthy();
  });
});

describe('reference-data cache', () => {
  afterEach(() => {
    clearReferenceData();
    vi.restoreAllMocks();
  });

  function mockFetchOnce(payload: unknown) {
    return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(payload),
    } as Response);
  }

  it('fetches once per session and reuses across callers', async () => {
    const fetchSpy = mockFetchOnce({ buildings: [{ id: 'b1' }] });
    const [first, second] = await Promise.all([getBuildings(), getBuildings()]);
    const third = await getBuildings();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first).toEqual([{ id: 'b1' }]);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('refetches after invalidation (post-mutation)', async () => {
    const fetchSpy = mockFetchOnce({ vendors: [] });
    await getVendors();
    invalidateReferenceData('vendors');
    await getVendors();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('does not cache failures — the next caller retries', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ buildings: [] }),
      } as Response);
    await expect(getBuildings()).rejects.toThrow('offline');
    await expect(getBuildings()).resolves.toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
