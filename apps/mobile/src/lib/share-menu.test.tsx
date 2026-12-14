import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { share } from '@/platform/share';
import type { PreparedShare, ShareRequest } from '@/platform/share';
import { shareFake } from '@/test/platform/share';

import { useShareMenu } from './share-menu';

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

afterEach(() => {
  vi.restoreAllMocks();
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

async function select(hook: Hook, id: 'shareLink' | 'copyLink'): Promise<void> {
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

  it('a second open releases the first', async () => {
    const prepare = vi.spyOn(share, 'prepare');
    const release = vi.spyOn(share, 'release');
    const hook = mount();

    await openMenu(hook, POST_REQUEST);
    await openMenu(hook, USER_REQUEST);

    const made = await madeBy(prepare);
    expect(made).toHaveLength(2);
    expect(releasedIds(release)).toEqual([made[0]]);
    expect(hook.result.current.vm.open).toBe(true);
    expect(shareFake.calls).toEqual([
      { op: 'prepare', kind: 'link', url: POST_REQUEST.url },
      { op: 'release', kind: 'link', url: POST_REQUEST.url },
      { op: 'prepare', kind: 'link', url: USER_REQUEST.url },
    ]);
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
});
