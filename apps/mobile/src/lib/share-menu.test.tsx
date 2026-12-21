import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { navigateTo, resetNavigationState, setFeedEventSink } from '@/lib/navigation';
import type { FeedOrigin, FeedOriginEvent } from '@/lib/navigation';
import { peekPendingShare, resetShareHandoff } from '@/lib/share-handoff';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import type { ShareMenuItemId } from '@/lib/view-models/common.types';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome, ShareRequest } from '@/platform/share';
import { shareFake } from '@/test/platform/share';

import { SHARE_IMAGE_WAIT_MS, useShareMenu } from './share-menu';
import type { ShareMenuExtras } from './share-menu';

// "Send in a message" navigates; the test reads where it went.
vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  navigateTo: vi.fn(),
}));

const POST_REQUEST: ShareRequest = {
  kind: 'link',
  url: 'https://example.test/p/01890000-0000-7000-8000-000000000711',
  title: '@test_ames',
};
const USER_REQUEST: ShareRequest = {
  kind: 'link',
  url: 'https://example.test/u/test_bell',
  title: '@test_bell',
};
const OFFICE_REQUEST: ShareRequest = {
  kind: 'office',
  officeId: '01890000-0000-7000-8000-000000000701',
  url: 'https://example.test/office/zz-fixture-office',
  title: 'Fixture office',
  locale: 'en',
};
const ORIGIN: FeedOrigin = {
  snapshotId: 'fixture-snapshot',
  position: 3,
  itemKey: 'office:fixture',
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(navigateTo).mockClear();
  resetNavigationState();
  resetShareHandoff();
});

function mount() {
  return renderHook(() => useShareMenu());
}

type Hook = ReturnType<typeof mount>;

/** Opens the menu and lets prepare answer. */
async function openMenu(hook: Hook, request: ShareRequest = POST_REQUEST): Promise<void> {
  await act(async () => {
    hook.result.current.open(request);
    await Promise.resolve();
  });
}

async function select(hook: Hook, id: ShareMenuItemId): Promise<void> {
  await act(async () => {
    hook.result.current.vm.onSelect(id);
    await Promise.resolve();
  });
}

function ops(): string[] {
  return shareFake.calls.map((call) => call.op);
}

/** What each prepare call answered, in order. */
async function madeBy(spy: { mock: { results: { value: unknown }[] } }): Promise<string[]> {
  const made = await Promise.all(
    spy.mock.results.map((result) => result.value as Promise<PreparedShare>), // prepare's answers
  );
  return made.map((each) => each.id);
}

function releasedIds(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((call) => (call[0] as PreparedShare).id); // release's one argument
}

describe('useShareMenu', () => {
  it('prepares when it opens and releases when it closes', async () => {
    const prepare = vi.spyOn(share, 'prepare');
    const release = vi.spyOn(share, 'release');
    const hook = mount();
    expect(hook.result.current.vm.open).toBe(false);

    await openMenu(hook);
    expect(hook.result.current.vm.open).toBe(true);
    expect(ops()).toEqual(['prepare']);

    act(() => {
      hook.result.current.vm.onClose();
    });
    expect(hook.result.current.vm.open).toBe(false);
    expect(ops()).toEqual(['prepare', 'release']);
    expect(releasedIds(release)).toEqual(await madeBy(prepare));

    // Closing again releases nothing more.
    act(() => {
      hook.result.current.vm.onClose();
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('offers what the device can do', async () => {
    shareFake.setCapabilities({ nativeSheetSupported: true, copySupported: false });
    const phone = mount();
    await openMenu(phone);
    expect(phone.result.current.vm.items).toEqual(['shareLink']);

    shareFake.setCapabilities({ nativeSheetSupported: true, copySupported: true });
    const web = mount();
    await openMenu(web);
    expect(web.result.current.vm.items).toEqual(['shareLink', 'copyLink']);

    shareFake.reset();
    shareFake.setCapabilities({ nativeSheetSupported: false, copySupported: false });
    const none = mount();
    await openMenu(none);
    expect(none.result.current.vm.open).toBe(false);
    expect(none.result.current.vm.notice).toEqual({ seq: 1, kind: 'failed' });
    expect(ops()).toEqual([]);
  });

  it('copies and says so', async () => {
    shareFake.setCapabilities({ nativeSheetSupported: false, copySupported: true });
    shareFake.scriptOutcome('copyLink', 'copied');
    const hook = mount();
    await openMenu(hook);
    expect(hook.result.current.vm.items).toEqual(['copyLink']);

    await select(hook, 'copyLink');

    expect(hook.result.current.vm.open).toBe(false);
    expect(hook.result.current.vm.notice).toEqual({ seq: 1, kind: 'copied' });
    expect(ops()).toEqual(['prepare', 'copyLink', 'release']);
  });

  it('closes after sharing or cancelling', async () => {
    const hook = mount();
    await openMenu(hook);
    await select(hook, 'shareLink');
    expect(hook.result.current.vm.open).toBe(false);
    expect(hook.result.current.vm.notice).toBeNull();

    shareFake.scriptOutcome('shareLink', 'cancelled');
    await openMenu(hook);
    await select(hook, 'shareLink');
    expect(hook.result.current.vm.open).toBe(false);
    expect(hook.result.current.vm.notice).toBeNull();
    expect(ops()).toEqual(['prepare', 'shareLink', 'release', 'prepare', 'shareLink', 'release']);
  });

  it('keeps the menu open when sharing fails', async () => {
    shareFake.setCapabilities({ nativeSheetSupported: true, copySupported: true });
    shareFake.scriptOutcome('shareLink', 'failed');
    const hook = mount();
    await openMenu(hook);

    await select(hook, 'shareLink');

    expect(hook.result.current.vm.open).toBe(true);
    expect(hook.result.current.vm.items).toEqual(['shareLink', 'copyLink']);
    expect(hook.result.current.vm.notice).toEqual({ seq: 1, kind: 'failed' });

    // The other item still works on the same prepared share, and the next notice is a new one.
    await select(hook, 'copyLink');
    expect(hook.result.current.vm.notice).toEqual({ seq: 2, kind: 'copied' });
    expect(ops()).toEqual(['prepare', 'shareLink', 'copyLink', 'release']);
  });

  it('the share call is not delayed', async () => {
    const hook = mount();
    await openMenu(hook);
    let enteredInTheTap = false;
    act(() => {
      hook.result.current.vm.onSelect('shareLink');
      enteredInTheTap = shareFake.calls.at(-1)?.op === 'shareLink';
    });
    expect(enteredInTheTap).toBe(true);
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('selects nothing before the share is prepared', () => {
    const hook = mount();
    act(() => {
      hook.result.current.vm.onSelect('shareLink');
    });
    expect(ops()).toEqual([]);
  });

  it('a second open while the menu is open does nothing', async () => {
    const hook = mount();
    await openMenu(hook, POST_REQUEST);
    await openMenu(hook, USER_REQUEST);

    expect(hook.result.current.vm.open).toBe(true);
    expect(shareFake.calls).toEqual([{ op: 'prepare', kind: 'link', url: POST_REQUEST.url }]);
  });

  it('closing before prepare answers releases what it made', async () => {
    const prepare = vi.spyOn(share, 'prepare');
    const release = vi.spyOn(share, 'release');
    const hook = mount();

    await act(async () => {
      hook.result.current.open(POST_REQUEST);
      hook.result.current.vm.onClose();
      await Promise.resolve();
    });

    expect(hook.result.current.vm.open).toBe(false);
    expect(releasedIds(release)).toEqual(await madeBy(prepare));
    expect(ops()).toEqual(['prepare', 'release']);
  });

  it('unmounting releases', async () => {
    const prepare = vi.spyOn(share, 'prepare');
    const release = vi.spyOn(share, 'release');
    const hook = mount();
    await openMenu(hook);

    hook.unmount();

    expect(releasedIds(release)).toEqual(await madeBy(prepare));
  });

  it('an office share prepares the link and the image', async () => {
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    expect(shareFake.calls).toEqual([
      { op: 'prepare', kind: 'link', url: OFFICE_REQUEST.url },
      { op: 'prepare', kind: 'office', url: OFFICE_REQUEST.url },
    ]);
  });

  it('the menu opens with the image items when the image is ready in time', async () => {
    shareFake.setCapabilities({
      nativeSheetSupported: true,
      copySupported: true,
      downloadSupported: true,
    });
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    expect(hook.result.current.vm.open).toBe(true);
    expect(hook.result.current.vm.items).toEqual([
      'shareImage',
      'shareLink',
      'copyLink',
      'downloadImage',
    ]);
  });

  it('an image that came in time without the file adds no item and is released at close', async () => {
    shareFake.scriptPrepare('noImage');
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    expect(hook.result.current.vm.items).toEqual(['shareLink']);
    act(() => {
      hook.result.current.vm.onClose();
    });
    expect(ops()).toEqual(['prepare', 'prepare', 'release', 'release']);
  });

  it('the menu opens at 1,000 ms without the image when it is late, and the late image is released', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    shareFake.scriptPrepare('pending');
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    expect(ops()).toEqual(['prepare', 'prepare']);

    await act(async () => {
      vi.advanceTimersByTime(SHARE_IMAGE_WAIT_MS - 1);
      await Promise.resolve();
    });
    expect(hook.result.current.vm.open).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
    });
    expect(hook.result.current.vm.open).toBe(true);
    expect(hook.result.current.vm.items).toEqual(['shareLink']);

    await act(async () => {
      shareFake.resolvePending(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(shareFake.calls.at(-1)).toEqual({
      op: 'release',
      kind: 'office',
      url: OFFICE_REQUEST.url,
    });
    expect(hook.result.current.vm.items).toEqual(['shareLink']);

    // Selecting still works on the link; the late image is never shared.
    await select(hook, 'shareImage');
    expect(ops().filter((op) => op === 'shareImage')).toEqual([]);
    expect(hook.result.current.vm.notice).toEqual({ seq: 1, kind: 'failed' });
  });

  it('an image ready before the wait ends opens the menu at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    shareFake.scriptPrepare('pending');
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    await act(async () => {
      vi.advanceTimersByTime(400);
      shareFake.resolvePending(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hook.result.current.vm.items).toEqual(['shareImage', 'shareLink']);
    // The wait was cleared: nothing changes when it would have ended.
    await act(async () => {
      vi.advanceTimersByTime(SHARE_IMAGE_WAIT_MS);
      await Promise.resolve();
    });
    expect(hook.result.current.vm.items).toEqual(['shareImage', 'shareLink']);
    expect(ops()).toEqual(['prepare', 'prepare']);
  });

  it('selecting Share image calls the module before anything is awaited', async () => {
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    let calledInTheTap = false;
    act(() => {
      hook.result.current.vm.onSelect('shareImage');
      calledInTheTap = shareFake.calls.at(-1)?.op === 'shareImage';
    });
    expect(calledInTheTap).toBe(true);
    expect(shareFake.calls.at(-1)).toEqual({
      op: 'shareImage',
      kind: 'office',
      url: OFFICE_REQUEST.url,
    });
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('download image runs on the prepared image', async () => {
    shareFake.setCapabilities({
      nativeSheetSupported: false,
      copySupported: true,
      downloadSupported: true,
    });
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    expect(hook.result.current.vm.items).toEqual(['copyLink', 'downloadImage']);
    await select(hook, 'downloadImage');
    expect(hook.result.current.vm.open).toBe(false);
    expect(hook.result.current.vm.notice).toBeNull();
    expect(shareFake.calls).toContainEqual({
      op: 'downloadImage',
      kind: 'office',
      url: OFFICE_REQUEST.url,
    });
  });

  it('a share event is reported for shared, copied and downloaded only', async () => {
    shareFake.setCapabilities({
      nativeSheetSupported: true,
      copySupported: true,
      downloadSupported: true,
    });
    const events: [FeedOrigin, FeedOriginEvent][] = [];
    setFeedEventSink((origin, event) => {
      events.push([origin, event]);
    });
    const cases: [ShareMenuItemId, ShareOutcome, number][] = [
      ['shareImage', 'shared', 1],
      ['shareLink', 'shared', 1],
      ['copyLink', 'copied', 1],
      ['downloadImage', 'downloaded', 1],
      ['shareImage', 'cancelled', 0],
      ['shareLink', 'unsupported', 0],
      ['downloadImage', 'failed', 0],
    ];
    for (const [item, outcome, count] of cases) {
      events.length = 0;
      shareFake.scriptOutcome(item, outcome);
      const hook = mount();
      await act(async () => {
        hook.result.current.open(OFFICE_REQUEST, { feedOrigin: ORIGIN });
        await Promise.resolve();
        await Promise.resolve();
      });
      await select(hook, item);
      expect(events, `${item} ${outcome}`).toEqual(count === 0 ? [] : [[ORIGIN, 'share']]);
      hook.unmount();
    }

    // Without an origin nothing is reported.
    events.length = 0;
    shareFake.scriptOutcome('shareLink', 'shared');
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    await select(hook, 'shareLink');
    expect(events).toEqual([]);
  });

  it('drops a successful share when the tracker stops and restarts', async () => {
    const sink = vi.fn();
    const stop = setFeedEventSink(sink);
    const hook = mount();
    await act(async () => {
      hook.result.current.open(POST_REQUEST, { feedOrigin: ORIGIN });
      await Promise.resolve();
    });
    let finish = () => {};
    vi.spyOn(share, 'shareLink').mockReturnValue(
      new Promise<ShareOutcome>((resolve) => {
        finish = () => {
          resolve('shared');
        };
      }),
    );
    await select(hook, 'shareLink');
    hook.unmount();
    stop();
    const unregister = setFeedEventSink(sink);
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    unregister();
    expect(sink).not.toHaveBeenCalled();
  });

  it('closing releases both prepared shares', async () => {
    const prepare = vi.spyOn(share, 'prepare');
    const release = vi.spyOn(share, 'release');
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    act(() => {
      hook.result.current.vm.onClose();
    });
    expect(releasedIds(release).sort()).toEqual((await madeBy(prepare)).sort());
    expect(shareFake.calls.filter((call) => call.op === 'release')).toEqual([
      { op: 'release', kind: 'link', url: OFFICE_REQUEST.url },
      { op: 'release', kind: 'office', url: OFFICE_REQUEST.url },
    ]);
  });

  it('a second open while one is pending does nothing', async () => {
    shareFake.scriptPrepare('pending');
    const hook = mount();
    await openMenu(hook, OFFICE_REQUEST);
    await openMenu(hook, POST_REQUEST);
    expect(ops()).toEqual(['prepare', 'prepare']);
    expect(hook.result.current.vm.open).toBe(false);

    // Closing while the image is pending releases it when it lands.
    act(() => {
      hook.result.current.vm.onClose();
    });
    await act(async () => {
      shareFake.resolvePending(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      shareFake.calls.filter((call) => call.op === 'release').map((call) => call.kind),
    ).toEqual(['link', 'office']);
    expect(hook.result.current.vm.open).toBe(false);
  });

  describe('the extra items', () => {
    const POST = fixturePost();
    const NO_EXTRAS: ShareMenuExtras = {
      onRepost: null,
      onShareToFollowers: null,
      sendInMessage: null,
    };

    async function openWith(hook: Hook, extras?: ShareMenuExtras): Promise<void> {
      await act(async () => {
        hook.result.current.open(POST_REQUEST, {
          feedOrigin: ORIGIN,
          ...(extras === undefined ? {} : { extras }),
        });
        await Promise.resolve();
      });
    }

    function selectExtra(hook: Hook, id: string): void {
      const item = hook.result.current.vm.extraItems.find((each) => each.id === id);
      if (item === undefined) throw new Error(`no extra item ${id}`);
      act(() => {
        item.onSelect();
      });
    }

    it('extraItems is empty without extras', async () => {
      const hook = mount();
      expect(hook.result.current.vm.extraItems).toEqual([]);
      await openWith(hook);
      expect(hook.result.current.vm.open).toBe(true);
      expect(hook.result.current.vm.extraItems).toEqual([]);
      act(() => {
        hook.result.current.vm.onClose();
      });
      await openWith(hook, NO_EXTRAS);
      expect(hook.result.current.vm.extraItems).toEqual([]);
    });

    it('selecting Repost closes the menu, releases the prepared shares and calls onRepost', async () => {
      const prepare = vi.spyOn(share, 'prepare');
      const release = vi.spyOn(share, 'release');
      const order: string[] = [];
      release.mockImplementation(() => {
        order.push('release');
      });
      const onRepost = vi.fn(() => {
        order.push('repost');
      });
      const hook = mount();
      await openWith(hook, { ...NO_EXTRAS, onRepost, sendInMessage: { type: 'post', post: POST } });
      expect(hook.result.current.vm.extraItems.map((each) => each.id)).toEqual([
        'repost',
        'sendInMessage',
      ]);

      selectExtra(hook, 'repost');
      expect(hook.result.current.vm.open).toBe(false);
      expect(hook.result.current.vm.extraItems).toEqual([]);
      expect(onRepost).toHaveBeenCalledTimes(1);
      // The menu let go of what it prepared before the dialog opened.
      expect(order).toEqual(['release', 'repost']);
      expect(releasedIds(release)).toEqual(await madeBy(prepare));
      expect(navigateTo).not.toHaveBeenCalled();
    });

    it('selecting Share with your followers calls onShareToFollowers', async () => {
      const onShareToFollowers = vi.fn();
      const hook = mount();
      await openWith(hook, { ...NO_EXTRAS, onShareToFollowers });
      selectExtra(hook, 'shareToFollowers');
      expect(onShareToFollowers).toHaveBeenCalledTimes(1);
      expect(hook.result.current.vm.open).toBe(false);
    });

    it('selecting Send in a message hands the item over and opens the picker', async () => {
      const item = { type: 'post', post: POST } as const;
      const hook = mount();
      await openWith(hook, { ...NO_EXTRAS, sendInMessage: item });
      selectExtra(hook, 'sendInMessage');
      expect(hook.result.current.vm.open).toBe(false);
      expect(peekPendingShare()).toBe(item);
      expect(navigateTo).toHaveBeenCalledTimes(1);
      expect(navigateTo).toHaveBeenCalledWith('/messages?share=1');
    });

    it('the extras report no share event', async () => {
      const events: [FeedOrigin, FeedOriginEvent][] = [];
      setFeedEventSink((origin, event) => {
        events.push([origin, event]);
      });
      const hook = mount();
      const extras: ShareMenuExtras = {
        onRepost: vi.fn(),
        onShareToFollowers: vi.fn(),
        sendInMessage: { type: 'post', post: POST },
      };
      for (const id of ['repost', 'shareToFollowers', 'sendInMessage']) {
        await openWith(hook, extras);
        selectExtra(hook, id);
      }
      expect(events).toEqual([]);
    });

    it('an extra item does nothing once the menu has closed', async () => {
      const onRepost = vi.fn();
      const hook = mount();
      await openWith(hook, { ...NO_EXTRAS, onRepost });
      const stale = hook.result.current.vm.extraItems[0];
      act(() => {
        hook.result.current.vm.onClose();
      });
      act(() => {
        stale?.onSelect();
      });
      expect(onRepost).not.toHaveBeenCalled();
    });
  });
});
