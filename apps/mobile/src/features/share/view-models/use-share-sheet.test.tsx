import type { SharePreview } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigateTo } from '@/lib/navigation';
import { setSessionPresence } from '@/lib/session-state';
import { hideShareWindow, openShare, shareWindow, showSharesOpen } from '@/lib/shares-open';
import { peekPendingShare, resetShareHandoff } from '@/lib/share-handoff';
import { sharedOffice, sharedPerson } from '@/ui/present/shared-thing.fixtures';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';

import { ANSWER_WAIT_MS } from '../data/share-requests';

import type { ShareTarget } from './share-sheet.types';
import { useShareSheet } from './use-share-sheet';
import type { ShareNews } from './use-share-sheet';

// The window leads away; the test reads where it went.
vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  navigateTo: vi.fn(),
}));

const OFFICE: ShareTarget = { type: 'office', key: sharedOffice.key, known: sharedOffice };
const PREVIEW: SharePreview = { shared: sharedOffice, refusal: null, earlier: null, open: true };

let stub: ApiStub;
let previewReply: StubReply;
const news: ShareNews[] = [];
const onNews = (each: ShareNews): void => {
  news.push(each);
};

beforeEach(() => {
  showSharesOpen(true);
  configureTestApiClient();
  setSessionPresence('present');
  shareFake.setCapabilities({ nativeSheetSupported: true, copySupported: true });
  previewReply = json(200, PREVIEW);
  stub = installApiStub([{ method: 'GET', path: '/v1/shares/preview', reply: () => previewReply }]);
});

afterEach(() => {
  showSharesOpen(null);
  news.length = 0;
  hideShareWindow({ forget: true });
  resetShareHandoff();
  vi.mocked(navigateTo).mockClear();
});

function mount(target: ShareTarget = OFFICE) {
  openShare(target);
  const { opening } = shareWindow();
  if (opening === null) throw new Error('nothing is open');
  return renderHookWithClient(
    ({ open }: { open: boolean }) => useShareSheet(opening, open, onNews),
    {
      initialProps: { open: true },
    },
  );
}
type Hook = ReturnType<typeof mount>;

function vm(hook: Hook) {
  return hook.result.current;
}

describe('useShareSheet', () => {
  it('stands at once with what the page knows and takes the card of the answer', async () => {
    previewReply = json(200, { ...PREVIEW, shared: sharedPerson });
    const hook = mount();
    expect(vm(hook).card).toEqual({ status: 'ready', shared: sharedOffice });
    await waitFor(() => {
      expect(vm(hook).card).toEqual({ status: 'ready', shared: sharedPerson });
    });
    expect(stub.requests[0]?.query).toEqual({ type: 'office', key: sharedOffice.key });
  });

  it('without a known card it waits, and a card that does not come can be asked for again', async () => {
    previewReply = apiError(503, 'unavailable');
    const hook = mount({ type: 'office', key: sharedOffice.key });
    expect(vm(hook).card.status).toBe('loading');
    await waitFor(() => {
      expect(vm(hook).card.status).toBe('failed');
    });
    previewReply = json(200, PREVIEW);
    act(() => {
      const { card } = vm(hook);
      if (card.status === 'failed') card.onRetry();
    });
    expect(vm(hook).card.status).toBe('loading');
    await waitFor(() => {
      expect(vm(hook).card.status).toBe('ready');
    });
  });

  it('after half a minute without an answer the card can be asked for again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    previewReply = { kind: 'hang' };
    const hook = mount({ type: 'office', key: sharedOffice.key });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    });
    vi.useRealTimers();
    await waitFor(() => {
      expect(vm(hook).card.status).toBe('failed');
    });
  });

  it('says one thing of what is not here, with no way to share it', async () => {
    previewReply = apiError(404, 'not_found');
    const hook = mount({ ...OFFICE, path: '/office/fixture' });
    await waitFor(() => {
      expect(vm(hook).card).toEqual({ status: 'missing' });
    });
    expect(vm(hook)).toMatchObject({ onMessage: null, onCopy: null, onMore: null });
  });

  it('copies the link of a thing that has no card, says so and closes', async () => {
    previewReply = json(200, { ...PREVIEW, shared: null, refusal: 'not_shareable' });
    const hook = mount({ type: 'office', key: 'ended', path: '/office/fixture-ended' });
    // No card came with the answer, and asking again would bring none.
    await waitFor(() => {
      expect(vm(hook).card).toEqual({ status: 'none' });
    });
    await waitFor(() => {
      expect(vm(hook).onCopy).not.toBeNull();
    });
    act(() => {
      vm(hook).onCopy?.();
    });
    const copied = shareFake.calls.find((call) => call.op === 'copyLink');
    expect(copied?.url).toContain('/office/fixture-ended');
    await waitFor(() => {
      expect(news).toEqual(['copied']);
    });
    expect(shareWindow().open).toBe(false);
  });

  it('only ever reads: nothing is sent to anybody by opening, copying or closing it', async () => {
    const hook = mount();
    await waitFor(() => {
      expect(vm(hook).onCopy).not.toBeNull();
    });
    act(() => {
      vm(hook).onCopy?.();
    });
    await waitFor(() => {
      expect(news).toEqual(['copied']);
    });
    expect(new Set(stub.requests.map((request) => request.method))).toEqual(new Set(['GET']));
  });

  it('calls the system window within the press, and giving it up leaves ours open', async () => {
    shareFake.scriptOutcome('shareLink', 'cancelled');
    const hook = mount();
    await waitFor(() => {
      expect(vm(hook).onMore).not.toBeNull();
    });
    act(() => {
      vm(hook).onMore?.();
      expect(shareFake.calls.at(-1)?.op).toBe('shareLink');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(shareWindow().open).toBe(true);
    expect(news).toEqual([]);
  });

  it('offers only what the device can do, and lets the link go as it closes', async () => {
    shareFake.setCapabilities({ copySupported: false });
    const hook = mount();
    await waitFor(() => {
      expect(vm(hook).onMore).not.toBeNull();
    });
    expect(vm(hook).onCopy).toBeNull();
    hook.rerender({ open: false });
    const made = shareFake.calls.filter((call) => call.op === 'prepare').length;
    expect(shareFake.calls.filter((call) => call.op === 'release')).toHaveLength(made);
  });

  it('sends an office in a message, and a fact by its link alone', () => {
    const hook = mount();
    act(() => {
      vm(hook).onMessage?.();
    });
    expect(peekPendingShare()).toEqual({ type: 'office', office: sharedOffice.details.office });
    expect(navigateTo).toHaveBeenCalledWith('/chats?share=1');
    hook.unmount();
    const person = mount({ type: 'person', key: sharedPerson.key, known: sharedPerson });
    expect(vm(person).onMessage).toBeNull();
  });

  it('a visitor has the link at once and no message', async () => {
    setSessionPresence('absent');
    const hook = mount();
    expect(vm(hook).onMessage).toBeNull();
    await waitFor(() => {
      expect(vm(hook).onCopy).not.toBeNull();
    });
  });
});
