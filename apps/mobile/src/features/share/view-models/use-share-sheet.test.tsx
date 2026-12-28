import type { SharePreview } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigateTo, resetNavigationState, setFeedEventSink } from '@/lib/navigation';
import { setSessionPresence } from '@/lib/session-state';
import { showSharesOpen } from '@/lib/shares-open';
import { storage } from '@/platform/storage';
import { peekPendingShare, resetShareHandoff } from '@/lib/share-handoff';
import { sharedOffice, sharedPerson } from '@/ui/present/shared-thing.fixtures';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';

import { ANSWER_WAIT_MS } from '../data/share-requests';

import type { ShareTarget } from './share-sheet.types';
import {
  keepWords,
  keptWords,
  openShare,
  resetShareStore,
  shareWindow,
  takeWaiting,
} from './share-store';
import { useShareSheet } from './use-share-sheet';
import type { ShareNews } from './use-share-sheet';

// The window leads away; the test reads where it went.
vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  navigateTo: vi.fn(),
}));

const OFFICE: ShareTarget = { type: 'office', key: sharedOffice.key, known: sharedOffice };
const PREVIEW: SharePreview = { shared: sharedOffice, refusal: null, earlier: null, open: true };
const POST = fixturePost();

let stub: ApiStub;
let previewReply: StubReply;
let sendReply: StubReply;
let stubSend: (() => StubReply) | null = null;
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
  sendReply = json(200, { outcome: 'created', post: POST, replaceable: false });
  stub = installApiStub([
    { method: 'GET', path: '/v1/shares/preview', reply: () => previewReply },
    { method: 'POST', path: '/v1/shares', reply: () => stubSend?.() ?? sendReply },
  ]);
});

afterEach(() => {
  showSharesOpen(null);
  news.length = 0;
  stubSend = null;
  resetShareStore();
  resetShareHandoff();
  resetNavigationState();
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
function posts() {
  return stub.requests.filter((request) => request.method === 'POST');
}
/** Presses the main button and lets the answer come. */
async function send(hook: Hook): Promise<void> {
  act(() => {
    vm(hook).onShare();
  });
  // A window that closes keeps its button waiting while it goes.
  await waitFor(() => {
    expect(vm(hook).sending && shareWindow().open).toBe(false);
  });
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

  it('shares with the trimmed words, says so and closes', async () => {
    const hook = mount();
    act(() => {
      vm(hook).onNote('  Worth a look.  ');
    });
    await send(hook);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toMatchObject({
      type: 'office',
      key: sharedOffice.key,
      note: 'Worth a look.',
    });
    expect(news).toEqual([{ kind: 'shared', postId: POST.id }]);
    expect(shareWindow().open).toBe(false);
    expect(keptWords(OFFICE)).toBe('');
  });

  it('a line of spaces is no words, and a share that takes the place of an older one ends the same way', async () => {
    sendReply = json(200, { outcome: 'replaced', post: POST, replaceable: false });
    const hook = mount();
    act(() => {
      vm(hook).onNote('   ');
    });
    await send(hook);
    expect(posts()[0]?.body).toMatchObject({ note: null });
    expect(news).toEqual([{ kind: 'shared', postId: POST.id }]);
  });

  it('an earlier share stays open, keeps the words and leads to it', async () => {
    sendReply = json(200, { outcome: 'existing', post: POST, replaceable: false });
    const hook = mount();
    act(() => {
      vm(hook).onNote('Again.');
    });
    await send(hook);
    expect(shareWindow().open).toBe(true);
    expect(news).toEqual([]);
    expect(vm(hook)).toMatchObject({
      note: 'Again.',
      earlier: { postId: POST.id, replaceable: false },
    });
    act(() => {
      vm(hook).onSeeEarlier();
    });
    expect(navigateTo).toHaveBeenCalledWith(`/p/${POST.id}`);
    expect(keptWords(OFFICE)).toBe('Again.');
  });

  it('a refusal and a lost connection keep the words, and a retry sends the same id', async () => {
    sendReply = apiError(429, 'rate_limited');
    const hook = mount();
    act(() => {
      vm(hook).onNote('Worth a look.');
    });
    await send(hook);
    expect(vm(hook)).toMatchObject({ problem: 'rate_limited', note: 'Worth a look.' });
    sendReply = { kind: 'network_error' };
    await send(hook);
    expect(vm(hook)).toMatchObject({ problem: 'offline', note: 'Worth a look.' });
    act(() => {
      vm(hook).onNote('Worth a look now.');
    });
    expect(vm(hook).problem).toBeNull();
    sendReply = json(200, { outcome: 'created', post: POST, replaceable: false });
    await send(hook);
    const ids = posts().map((request) => (request.body as { id: string }).id); // the bodies this hook wrote
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
    expect(news).toHaveLength(1);
  });

  it.each([
    ['offline', (): StubReply => ({ kind: 'network_error' })],
    ['refused by the API', (): StubReply => apiError(503, 'unavailable')],
  ] as const)(
    '%s: the page keeps the words only where nobody knows if it was shared',
    async (name, reply) => {
      sendReply = reply();
      const hook = mount();
      act(() => {
        vm(hook).onNote('Worth a look.');
      });
      await send(hook);
      const lost = name === 'offline';
      expect(storage.get('share.waiting')?.note).toBe(lost ? 'Worth a look.' : undefined);
      // What is written afterwards waits too.
      act(() => {
        vm(hook).onNote('Worth a long look.');
      });
      expect(storage.get('share.waiting')?.note).toBe(lost ? 'Worth a long look.' : undefined);
      act(() => {
        vm(hook).onClose();
      });
      expect(storage.get('share.waiting')).toBeNull();
      expect(keptWords(OFFICE)).toBe('Worth a long look.');
    },
  );

  it('keeps nothing in the page once a second try has shared it', async () => {
    sendReply = { kind: 'network_error' };
    const hook = mount();
    act(() => {
      vm(hook).onNote('Worth a look.');
    });
    await send(hook);
    expect(storage.get('share.waiting')).not.toBeNull();
    sendReply = json(200, { outcome: 'created', post: POST, replaceable: false });
    await send(hook);
    expect(storage.get('share.waiting')).toBeNull();
    expect(keptWords(OFFICE)).toBe('');
  });

  it('names the earlier share it replaces only after it was shown', async () => {
    sendReply = json(200, { outcome: 'existing', post: POST, replaceable: true });
    const hook = mount();
    // Pressed before the preview answered.
    await send(hook);
    expect(posts()[0]?.body).toMatchObject({ replaces: null });
    expect(news).toEqual([]);
    expect(vm(hook).earlier).toMatchObject({ postId: POST.id, replaceable: true });
    sendReply = json(200, { outcome: 'replaced', post: POST, replaceable: false });
    await send(hook);
    expect(posts()[1]?.body).toMatchObject({ replaces: POST.id });
    expect(news).toEqual([{ kind: 'shared', postId: POST.id }]);
  });

  it('shares all the same where the earlier share is gone by then', async () => {
    const earlier = { postId: POST.id, createdAt: POST.createdAt, note: null, replaceable: true };
    previewReply = json(200, { ...PREVIEW, earlier });
    const hook = mount();
    await waitFor(() => {
      expect(vm(hook).earlier).toEqual(earlier);
    });
    const taken = sendReply;
    let first = true;
    sendReply = apiError(400, 'invalid_request', { fields: { replaces: 'not_allowed' } });
    stubSend = () => {
      const reply = first ? sendReply : taken;
      first = false;
      return reply;
    };
    await send(hook);
    expect(posts().map(({ body }) => (body as { replaces: string | null }).replaces)).toEqual([
      POST.id,
      null,
    ]);
    expect(news).toHaveLength(1);
  });

  it('a share whose first answer was lost ends as shared, and keeps words that are not in it', async () => {
    sendReply = { kind: 'network_error' };
    const hook = mount();
    act(() => {
      vm(hook).onNote('Worth a look.');
    });
    await send(hook);
    const { id } = posts()[0]?.body as { id: string }; // the body this hook wrote
    const stands = { ...POST, id, caption: 'Worth a look.' };
    sendReply = json(200, { outcome: 'existing', post: stands, replaceable: false });
    act(() => {
      vm(hook).onNote('Worth a second look.');
    });
    await send(hook);
    expect(news).toEqual([]);
    expect(vm(hook)).toMatchObject({
      note: 'Worth a second look.',
      earlier: { postId: id, note: 'Worth a look.' },
    });
    expect(keptWords(OFFICE)).toBe('Worth a second look.');
    act(() => {
      vm(hook).onNote('Worth a look.');
    });
    await send(hook);
    expect(news).toEqual([{ kind: 'shared', postId: id }]);
  });

  it('says that followers see it in a moment while its words are looked at', async () => {
    sendReply = json(200, {
      outcome: 'created',
      post: { ...POST, status: 'processing' },
      replaceable: false,
    });
    await send(mount());
    expect(news).toEqual([{ kind: 'posting' }]);
  });

  it('after half a minute without an answer it says so, and the window can go', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sendReply = { kind: 'hang' };
    const hook = mount();
    act(() => {
      vm(hook).onNote('Worth a look.');
    });
    act(() => {
      vm(hook).onShare();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS);
    });
    vi.useRealTimers();
    expect(vm(hook)).toMatchObject({ problem: 'unknown', sending: false, note: 'Worth a look.' });
    act(() => {
      vm(hook).onClose();
    });
    expect(shareWindow().open).toBe(false);
    expect(keptWords(OFFICE)).toBe('Worth a look.');
  });

  it('says one thing of what is not here, with no link and no second try', async () => {
    previewReply = apiError(404, 'not_found');
    const hook = mount({ ...OFFICE, path: '/office/fixture' });
    await waitFor(() => {
      expect(vm(hook).refusal).toBe('not_found');
    });
    expect(vm(hook)).toMatchObject({ card: { status: 'none' }, onCopy: null, onMore: null });
  });

  it('a refusal of the send asks for the reason', async () => {
    const hook = mount();
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    previewReply = json(200, { ...PREVIEW, refusal: 'under_review' });
    sendReply = apiError(422, 'shared_item_unavailable');
    await send(hook);
    await waitFor(() => {
      expect(vm(hook).refusal).toBe('under_review');
    });
    expect(vm(hook).problem).toBeNull();
  });

  it('two presses send one share, and the window stays while it is on its way', async () => {
    const hook = mount();
    act(() => {
      vm(hook).onShare();
      vm(hook).onShare();
    });
    act(() => {
      vm(hook).onClose();
    });
    expect(shareWindow().open).toBe(true);
    await waitFor(() => {
      expect(news).toHaveLength(1);
    });
    expect(posts()).toHaveLength(1);
  });

  it('starts with the words written before about the same thing', () => {
    keepWords(OFFICE, 'Kept.');
    expect(vm(mount()).note).toBe('Kept.');
  });

  it('says why a thing cannot be shared, and its link still works', async () => {
    previewReply = json(200, { ...PREVIEW, shared: null, refusal: 'not_shareable' });
    const hook = mount({ type: 'office', key: 'ended', path: '/office/fixture-ended' });
    await waitFor(() => {
      expect(vm(hook).refusal).toBe('not_shareable');
    });
    // No card came with the answer, and asking again would bring none.
    expect(vm(hook).card).toEqual({ status: 'none' });
    await waitFor(() => {
      expect(vm(hook).onCopy).not.toBeNull();
    });
    act(() => {
      vm(hook).onCopy?.();
    });
    const copied = shareFake.calls.find((call) => call.op === 'copyLink');
    expect(copied?.url).toContain('/office/fixture-ended');
    await waitFor(() => {
      expect(news).toEqual([{ kind: 'copied' }]);
    });
    expect(shareWindow().open).toBe(false);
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

  it('tells the feed item it came from of a share to followers and of a copied link', async () => {
    const told: string[] = [];
    setFeedEventSink((_origin, event) => {
      told.push(event);
    });
    const feedOrigin = { snapshotId: 'fixture-snapshot', position: 3, itemKey: 'office:fixture' };
    const hook = mount({ ...OFFICE, feedOrigin });
    await waitFor(() => {
      expect(vm(hook).onCopy).not.toBeNull();
    });
    act(() => {
      vm(hook).onCopy?.();
    });
    await waitFor(() => {
      expect(told).toEqual(['share']);
    });
    hook.unmount();
    await send(mount({ ...OFFICE, feedOrigin }));
    expect(told).toEqual(['share', 'repost']);
  });

  it('sends an office in a message, and a fact by its link alone', () => {
    const hook = mount();
    act(() => {
      vm(hook).onMessage?.();
    });
    expect(peekPendingShare()).toEqual({ type: 'office', office: sharedOffice.details.office });
    expect(navigateTo).toHaveBeenCalledWith('/messages?share=1');
    hook.unmount();
    const person = mount({ type: 'person', key: sharedPerson.key, known: sharedPerson });
    expect(vm(person).onMessage).toBeNull();
  });

  describe('a visitor', () => {
    beforeEach(() => {
      setSessionPresence('absent');
    });

    it('has the link at once and no message', async () => {
      const hook = mount();
      expect(vm(hook).onMessage).toBeNull();
      await waitFor(() => {
        expect(vm(hook).onCopy).not.toBeNull();
      });
    });

    it('is asked for an account at the main button, with the words kept', () => {
      const hook = mount();
      act(() => {
        vm(hook).onNote('Worth a look.');
      });
      act(() => {
        vm(hook).onShare();
      });
      expect(vm(hook).step).toBe('account');
      expect(posts()).toHaveLength(0);
      act(() => {
        vm(hook).onAccountBack();
      });
      expect(vm(hook)).toMatchObject({ step: 'share', note: 'Worth a look.' });
      act(() => {
        vm(hook).onAccount();
      });
      expect(vi.mocked(navigateTo).mock.calls[0]?.[0]).toMatch(/^\/sign-in/u);
      expect(shareWindow().open).toBe(false);
      expect(takeWaiting()).toBe(OFFICE);
      expect(keptWords(OFFICE)).toBe('Worth a look.');
    });

    it('so is one whose session has ended', async () => {
      setSessionPresence('present');
      sendReply = apiError(401, 'unauthenticated');
      const hook = mount();
      await send(hook);
      expect(vm(hook)).toMatchObject({ step: 'account', problem: null });
    });
  });
});
