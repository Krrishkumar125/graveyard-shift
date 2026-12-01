// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useShift } from '../src/lib/useShift.js';
import { fakeApi, pagedSnapshot } from './fixtures.js';

// Unmount after each test so no poll timer outlives the jsdom window.
afterEach(cleanup);

const settings = {
  scenario: 'bad_deploy' as const,
  seed: 1,
  speed: 60,
  messyNetwork: false,
  flakyCarrier: false,
  dropLogs: false,
  slowDeployFeed: false,
};

describe('useShift', () => {
  it('reports each page once, however many times it is polled', async () => {
    const snap = pagedSnapshot();
    const second = pagedSnapshot();
    const [first] = snap.inbox;
    if (!first) throw new Error('fixture has a page');
    second.inbox.push({ ...first, page: { ...first.page, pageId: 'inc-abcdef12-1-L2', level: 2 } });
    const getShift = vi.fn().mockResolvedValueOnce(snap).mockResolvedValue(second);
    const onNew = vi.fn();
    const { result } = renderHook(() => useShift(fakeApi({ getShift }), onNew, 10));

    await act(() => result.current.start(settings));
    await waitFor(() => {
      expect(getShift.mock.calls.length).toBeGreaterThanOrEqual(3);
    });
    expect(
      onNew.mock.calls.map(([pages]) =>
        (pages as { page: { pageId: string } }[]).map((p) => p.page.pageId),
      ),
    ).toEqual([['inc-abcdef12-1-L1'], ['inc-abcdef12-1-L2']]);
  });

  it('stops polling once the shift is over', async () => {
    const over = { ...pagedSnapshot(), done: true };
    const getShift = vi.fn().mockResolvedValue(over);
    const { result } = renderHook(() =>
      useShift(fakeApi({ startShift: () => Promise.resolve(over), getShift }), vi.fn(), 10),
    );
    await act(() => result.current.start(settings));
    await new Promise((r) => setTimeout(r, 60));
    expect(getShift).not.toHaveBeenCalled();
  });
});
