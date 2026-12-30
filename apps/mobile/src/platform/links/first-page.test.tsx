import { beforeEach, describe, expect, it, vi } from 'vitest';

// Read as text: which module comes first is what counts.
const SOURCES = import.meta.glob(['../../../index.ts', '../../../first-page.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const asked = vi.hoisted(() => ({ codes: [] as string[], comes: true }));

const code = (name: string) => () => {
  asked.codes.push(name);
  if (!asked.comes) throw new Error('no loader yet');
  return {};
};

/** Opens the app at a path, and says which code it asked for before anything else ran. */
async function openAt(openedAt: string | null, forAccount = false): Promise<string[]> {
  vi.resetModules();
  asked.codes = [];
  vi.doMock('expo', () => ({}));
  vi.doMock('@/platform/links/opened-path', () => ({
    openedPath: () => openedAt,
    isOpenedForAccount: () => forAccount,
  }));
  vi.doMock('@/lib/realtime/live-code', () => ({
    loadLiveUpdates: () => {
      asked.codes.push('live connection');
      return asked.comes ? Promise.resolve({}) : Promise.reject(new Error('it did not come'));
    },
  }));
  vi.doMock('@/platform/links/side-code', () => ({
    loadSideNavigation: () => asked.codes.push('side navigation'),
  }));
  vi.doMock('@/platform/links/joined-scripts', () => ({
    loadJoinedScript: () => asked.codes.push('joined file'),
  }));
  vi.doMock('../../../app/(tabs)/explore', code('page'));
  vi.doMock('../../features/explore/components/explore-ready', code('what draws it'));
  await import('../../../first-page');
  await new Promise((resolve) => setTimeout(resolve, 20));
  return asked.codes.filter(
    (name) => (name !== 'joined file' && name !== 'side navigation') || forAccount,
  );
}

beforeEach(() => {
  asked.comes = true;
});

describe('the code of the opened page', () => {
  it('is asked for at once where the page is Explore', async () => {
    await expect(openAt('/explore')).resolves.toEqual(
      expect.arrayContaining(['page', 'what draws it']),
    );
  });

  it('is left to the router on every other page and on a phone', async () => {
    await expect(openAt('/office/fixture-alder-school-board')).resolves.toEqual([]);
    await expect(openAt(null)).resolves.toEqual([]);
  });

  it('begins with the live connection where somebody is signed in, before the joined file', async () => {
    const both = ['live connection', 'side navigation', 'joined file'];
    await expect(openAt('/office/fixture-alder-school-board', true)).resolves.toEqual(both);
    asked.comes = false;
    await expect(openAt('/office/fixture-alder-school-board', true)).resolves.toEqual(both);
  });

  it('never stops the app when it cannot be asked for', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    asked.comes = false;
    await expect(openAt('/explore')).resolves.toBeInstanceOf(Array);
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('comes first of all, right after the loader of chunks', () => {
    const importsOf = (file: string): string[] =>
      [...(SOURCES[`../../../${file}`] ?? '').matchAll(/^import .*?'([^']+)';$/gm)].map(
        (match) => match[1] ?? '',
      );
    expect(importsOf('index.ts')[0]).toBe('./first-page');
    expect(importsOf('first-page.ts')[0]).toBe('expo');
  });
});
