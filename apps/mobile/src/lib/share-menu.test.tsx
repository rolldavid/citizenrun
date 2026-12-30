import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { navigateTo, resetNavigationState } from '@/lib/navigation';
import { peekPendingShare, resetShareHandoff } from '@/lib/share-handoff';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import type { ShareMenuItemId } from '@/lib/view-models/common.types';
import { share } from '@/platform/share';
import type { PreparedShare, ShareRequest } from '@/platform/share';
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

  it('says from the press on that the menu is coming, until it opens or nothing can be shared', async () => {
    const hook = mount();
    expect(hook.result.current.vm.opening).toBe(false);
    act(() => {
      hook.result.current.open(POST_REQUEST);
    });
    expect(hook.result.current.vm).toMatchObject({ open: false, opening: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.vm).toMatchObject({ open: true, opening: false });

    const failing = mount();
    vi.spyOn(share, 'prepare').mockRejectedValueOnce(new Error('nothing to share'));
    act(() => {
      failing.result.current.open(POST_REQUEST);
    });
    expect(failing.result.current.vm.opening).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(failing.result.current.vm).toMatchObject({ open: false, opening: false });
    expect(failing.result.current.vm.notice?.kind).toBe('failed');

    // Somebody closes it before it opened: nothing comes any more.
    const closed = mount();
    act(() => {
      closed.result.current.open(POST_REQUEST);
      closed.result.current.vm.onClose();
    });
    expect(closed.result.current.vm).toMatchObject({ open: false, opening: false });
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
    const MESSAGE = { type: 'post', post: POST } as const;
    const NO_EXTRAS: ShareMenuExtras = { sendInMessage: null };

    async function openWith(hook: Hook, extras?: ShareMenuExtras): Promise<void> {
      await act(async () => {
        hook.result.current.open(POST_REQUEST, extras === undefined ? {} : { extras });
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

    it('selecting Send in a message closes the menu, lets go of what was prepared, hands the item over and opens the picker', async () => {
      const prepare = vi.spyOn(share, 'prepare');
      const release = vi.spyOn(share, 'release');
      const order: string[] = [];
      release.mockImplementation(() => {
        order.push('release');
      });
      vi.mocked(navigateTo).mockImplementationOnce(() => {
        order.push('picker');
      });
      const hook = mount();
      await openWith(hook, { sendInMessage: MESSAGE });
      expect(hook.result.current.vm.extraItems.map((each) => each.id)).toEqual(['sendInMessage']);
      selectExtra(hook, 'sendInMessage');
      expect(hook.result.current.vm.open).toBe(false);
      expect(hook.result.current.vm.extraItems).toEqual([]);
      expect(order).toEqual(['release', 'picker']);
      expect(releasedIds(release)).toEqual(await madeBy(prepare));
      expect(peekPendingShare()).toBe(MESSAGE);
      expect(navigateTo).toHaveBeenCalledTimes(1);
      expect(navigateTo).toHaveBeenCalledWith('/chats?share=1');
    });

    it('an extra item does nothing once the menu has closed', async () => {
      const hook = mount();
      await openWith(hook, { sendInMessage: MESSAGE });
      const stale = hook.result.current.vm.extraItems[0];
      act(() => {
        hook.result.current.vm.onClose();
      });
      act(() => {
        stale?.onSelect();
      });
      expect(navigateTo).not.toHaveBeenCalled();
    });
  });
});
