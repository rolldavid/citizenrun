import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { PreparedShare, ShareModule, ShareRequest } from './types';

const rn = vi.hoisted(() => ({
  os: 'ios',
  shared: [] as unknown[],
  answer: (): Promise<{ action: string }> => Promise.resolve({ action: 'sharedAction' }),
}));
const lib = vi.hoisted(() => ({ downloads: 0, shares: 0 }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return rn.os;
    },
  },
  Share: {
    sharedAction: 'sharedAction',
    dismissedAction: 'dismissedAction',
    share: (content: unknown) => {
      rn.shared.push(content);
      return rn.answer();
    },
  },
}));
vi.mock('expo-file-system', () => ({
  File: {
    downloadFileAsync: () => {
      lib.downloads += 1;
      return Promise.resolve();
    },
  },
  Paths: { cache: 'fixture-cache' },
}));
vi.mock('expo-sharing', () => ({
  shareAsync: () => {
    lib.shares += 1;
    return Promise.resolve();
  },
}));

const LINK: ShareRequest = { kind: 'link', url: 'https://example.test/p/1', title: 'Post' };
const OFFICE: ShareRequest = {
  kind: 'office',
  officeId: 'fixture-office',
  url: 'https://example.test/office/fixture',
  title: 'Fixture office',
  locale: 'en',
};

async function native(os: 'ios' | 'android'): Promise<ShareModule> {
  rn.os = os;
  vi.resetModules();
  return (await vi.importActual<typeof NativeIndex>('./index.native')).share;
}

async function web(): Promise<ShareModule> {
  vi.resetModules();
  return (await vi.importActual<typeof WebIndex>('./index.web')).share;
}

const fetchSpy = vi.fn();

beforeEach(() => {
  rn.shared = [];
  rn.answer = () => Promise.resolve({ action: 'sharedAction' });
  lib.downloads = 0;
  lib.shares = 0;
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('both files', () => {
  it('export the link members only', async () => {
    const members = Object.keys(await native('ios')).sort();
    vi.stubGlobal('navigator', {});
    expect(Object.keys(await web()).sort()).toEqual(members);
    expect(members).toEqual([
      'copyLink',
      'copySupported',
      'nativeSheetSupported',
      'prepare',
      'release',
      'shareLink',
    ]);
  });

  it('prepare fetches nothing', async () => {
    vi.stubGlobal('navigator', {});
    for (const share of [await native('ios'), await web()]) {
      const link = await share.prepare(LINK);
      const office = await share.prepare(OFFICE);
      expect(link).toMatchObject({ request: LINK, hasImage: false });
      expect(office).toMatchObject({ request: OFFICE, hasImage: false });
      expect(link.id).not.toBe(office.id);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(lib.downloads).toBe(0);
    expect(lib.shares).toBe(0);
  });
});

describe('phones', () => {
  it('iOS shares the url', async () => {
    const share = await native('ios');
    await expect(share.shareLink(await share.prepare(LINK))).resolves.toBe('shared');
    expect(rn.shared).toEqual([{ url: LINK.url }]);
  });

  it('Android shares a message', async () => {
    rn.answer = () => Promise.resolve({ action: 'dismissedAction' });
    const share = await native('android');
    await expect(share.shareLink(await share.prepare(LINK))).resolves.toBe('cancelled');
    expect(rn.shared).toEqual([{ message: LINK.url, title: LINK.title }]);
  });

  it('a sheet that cannot report counts as shared, and an error is failed', async () => {
    rn.answer = () => Promise.resolve({ action: 'unknownAction' });
    const share = await native('android');
    const prepared = await share.prepare(LINK);
    await expect(share.shareLink(prepared)).resolves.toBe('shared');
    rn.answer = () => Promise.reject(new Error('fixture share failure'));
    await expect(share.shareLink(prepared)).resolves.toBe('failed');
  });

  it('phones have no copy', async () => {
    const share = await native('ios');
    expect(share.nativeSheetSupported).toBe(true);
    expect(share.copySupported).toBe(false);
    await expect(share.copyLink(await share.prepare(LINK))).resolves.toBe('unsupported');
  });

  it('release twice', async () => {
    const share = await native('ios');
    const prepared = await share.prepare(LINK);
    expect(() => {
      share.release(prepared);
      share.release(prepared);
    }).not.toThrow();
  });
});

describe('the web', () => {
  function prepared(request: ShareRequest = LINK): PreparedShare {
    return { id: 'fixture-share', request, hasImage: false };
  }

  it('web shares inside the tap', async () => {
    let called = false;
    const shareCall = vi.fn((data: unknown) => {
      called = Boolean(data);
      return Promise.resolve();
    });
    vi.stubGlobal('navigator', { share: shareCall, canShare: () => true });
    const share = await web();
    expect(share.nativeSheetSupported).toBe(true);
    const pending = share.shareLink(prepared());
    // Called before the returned promise is awaited: the tap's activation is still live.
    expect(called).toBe(true);
    expect(shareCall).toHaveBeenCalledWith({ url: LINK.url, title: LINK.title });
    await expect(pending).resolves.toBe('shared');
  });

  it('web without the API', async () => {
    vi.stubGlobal('navigator', {});
    const share = await web();
    expect(share.nativeSheetSupported).toBe(false);
    expect(share.copySupported).toBe(false);
    await expect(share.shareLink(prepared())).resolves.toBe('unsupported');
    await expect(share.copyLink(prepared())).resolves.toBe('unsupported');

    // share without canShare is not a sheet the app offers.
    vi.stubGlobal('navigator', { share: () => Promise.resolve() });
    expect((await web()).nativeSheetSupported).toBe(false);
  });

  it('web cancel and failure', async () => {
    const answers = [
      () => Promise.reject(new DOMException('fixture', 'AbortError')),
      () => Promise.reject(new TypeError('fixture')),
    ];
    vi.stubGlobal('navigator', {
      share: () => answers.shift()?.() ?? Promise.resolve(),
      canShare: () => true,
    });
    const share = await web();
    await expect(share.shareLink(prepared())).resolves.toBe('cancelled');
    await expect(share.shareLink(prepared())).resolves.toBe('failed');

    vi.stubGlobal('navigator', {
      share: () => {
        throw new TypeError('fixture');
      },
      canShare: () => true,
    });
    await expect((await web()).shareLink(prepared())).resolves.toBe('failed');
  });

  it('web copies', async () => {
    const written: string[] = [];
    let answer: () => Promise<void> = () => Promise.resolve();
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: (text: string) => {
          written.push(text);
          return answer();
        },
      },
    });
    const share = await web();
    expect(share.copySupported).toBe(true);
    const pending = share.copyLink(prepared());
    expect(written).toEqual([LINK.url]);
    await expect(pending).resolves.toBe('copied');
    answer = () => Promise.reject(new Error('fixture clipboard refusal'));
    await expect(share.copyLink(prepared())).resolves.toBe('failed');
  });

  it('release twice', async () => {
    vi.stubGlobal('navigator', {});
    const share = await web();
    expect(() => {
      share.release(prepared());
      share.release(prepared());
    }).not.toThrow();
  });
});
