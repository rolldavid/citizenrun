import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import { shareImageUrl } from './image-url';
import type { PreparedShare, ShareModule, ShareRequest } from './types';

const rn = vi.hoisted(() => ({
  os: 'ios',
  shared: [] as unknown[],
  answer: (): Promise<{ action: string }> => Promise.resolve({ action: 'sharedAction' }),
  copied: [] as string[],
  hasClipboard: true,
}));
type DownloadCall = { url: string; name: string; options: unknown };
const lib = vi.hoisted(() => ({
  downloads: [] as DownloadCall[],
  shares: [] as { uri: string; options: unknown }[],
  /** Cache files that exist, by name. */
  files: new Set<string>(),
  deleted: [] as string[],
  download: (): Promise<void> => Promise.resolve(),
  share: (): Promise<void> => Promise.resolve(),
  move: (): Promise<void> => Promise.resolve(),
}));

vi.mock('react-native', () => ({
  TurboModuleRegistry: {
    get: (name: string) =>
      name === 'Clipboard' && rn.hasClipboard
        ? {
            setString: (text: string) => {
              rn.copied.push(text);
            },
          }
        : null,
  },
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
vi.mock('expo-file-system', () => {
  class Directory {
    readonly uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    get exists(): boolean {
      return [...lib.files].some((name) => name.startsWith(`${this.uri}/`));
    }
    create(): void {
      // The files in it say that it is there.
    }
    delete(): void {
      lib.deleted.push(this.uri);
      for (const name of [...lib.files]) {
        if (name.startsWith(`${this.uri}/`)) lib.files.delete(name);
      }
    }
  }
  class File {
    readonly name: string;
    readonly uri: string;
    constructor(directory: string | Directory, name?: string) {
      if (name === undefined) {
        this.uri = this.name = typeof directory === 'string' ? directory : directory.uri;
        return;
      }
      const path = typeof directory === 'string' ? directory : directory.uri;
      this.name = typeof directory === 'string' ? name : `${path}/${name}`;
      this.uri = `${path}/${name}`;
    }
    get exists(): boolean {
      return lib.files.has(this.name);
    }
    delete(): void {
      lib.deleted.push(this.name);
      lib.files.delete(this.name);
    }
    move(to: File): Promise<void> {
      return lib.move().then(() => {
        lib.files.delete(this.name);
        lib.files.add(to.name);
      });
    }
    static downloadFileAsync(url: string, file: File, options?: unknown): Promise<File> {
      lib.downloads.push({ url, name: file.name, options });
      return lib.download().then(() => {
        lib.files.add(file.name);
        return file;
      });
    }
  }
  return { Directory, File, Paths: { cache: 'fixture-cache' } };
});
vi.mock('expo-sharing', () => ({
  shareAsync: (uri: string, options: unknown) => {
    lib.shares.push({ uri, options });
    return lib.share();
  },
}));

const LINK: ShareRequest = { kind: 'link', url: 'https://example.test/p/1', title: 'Post' };
const OFFICE: ShareRequest = {
  kind: 'office',
  officeId: 'o1',
  url: 'https://example.test/office/fixture',
  title: 'Fixture office',
  locale: 'en',
};
const IMAGE_PATH = '/og/office/o1.png?format=share&theme=light&locale=en';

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
  lib.downloads = [];
  lib.shares = [];
  lib.files = new Set();
  lib.deleted = [];
  lib.download = () => Promise.resolve();
  lib.share = () => Promise.resolve();
  lib.move = () => Promise.resolve();
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A document with a body that records the anchors clicked. */
function stubDocument(): { clicked: { href: string; download: string; rel: string }[] } {
  const clicked: { href: string; download: string; rel: string }[] = [];
  const children = new Set<unknown>();
  vi.stubGlobal('document', {
    createElement: () => {
      const anchor = {
        href: '',
        download: '',
        rel: '',
        click: () => {
          expect(children.has(anchor)).toBe(true);
          clicked.push({ href: anchor.href, download: anchor.download, rel: anchor.rel });
        },
        remove: () => {
          children.delete(anchor);
        },
      };
      return anchor;
    },
    body: {
      appendChild: (child: unknown) => {
        children.add(child);
      },
    },
  });
  return { clicked };
}

describe('both files', () => {
  it('export the same members', async () => {
    const members = Object.keys(await native('ios')).sort();
    vi.stubGlobal('navigator', {});
    expect(Object.keys(await web()).sort()).toEqual(members);
    expect(members).toEqual([
      'copyLink',
      'copySupported',
      'copyText',
      'downloadImage',
      'downloadSupported',
      'nativeSheetSupported',
      'prepare',
      'release',
      'saveFile',
      'saveOpened',
      'shareImage',
      'shareLink',
    ]);
  });

  it('a link prepare fetches nothing', async () => {
    vi.stubGlobal('navigator', {});
    for (const share of [await native('ios'), await web()]) {
      const first = await share.prepare(LINK);
      const second = await share.prepare(LINK);
      expect(first).toMatchObject({ request: LINK, hasImage: false });
      expect(first.id).not.toBe(second.id);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(lib.downloads).toEqual([]);
    expect(lib.shares).toEqual([]);
  });

  it('builds the image URL with format=share and theme=light', () => {
    expect(shareImageUrl('http://api.test', 'o1', 'en')).toBe(
      'http://api.test/og/office/o1.png?format=share&theme=light&locale=en',
    );
    expect(shareImageUrl('', 'o1', 'en')).toBe(
      '/og/office/o1.png?format=share&theme=light&locale=en',
    );
    // An id or locale is never read as part of the path or the query.
    expect(shareImageUrl('', 'a/b', 'en&x=1')).toBe(
      '/og/office/a%2Fb.png?format=share&theme=light&locale=en%26x%3D1',
    );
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

describe('phones and the office image', () => {
  it('phones download the office image to the cache with no headers', async () => {
    const share = await native('ios');
    const prepared = await share.prepare(OFFICE);
    expect(prepared).toMatchObject({ request: OFFICE, hasImage: true });
    expect(lib.downloads).toHaveLength(1);
    const [download] = lib.downloads;
    expect(download?.url).toBe(`http://api.test${IMAGE_PATH}`);
    expect(download?.name).toBe('share-o1.png');
    expect(download?.options).not.toHaveProperty('headers');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('phones overwrite an older copy', async () => {
    lib.files.add('share-o1.png');
    const share = await native('android');
    await expect(share.prepare(OFFICE)).resolves.toMatchObject({ hasImage: true });
    // The installed expo-file-system overwrites with idempotent instead of failing on the old copy.
    expect(lib.downloads[0]?.options).toEqual({ idempotent: true });
  });

  it('a failed download prepares without an image', async () => {
    lib.download = () => Promise.reject(new Error('fixture download failure'));
    const share = await native('ios');
    const prepared = await share.prepare(OFFICE);
    expect(prepared).toMatchObject({ request: OFFICE, hasImage: false });
    await expect(share.shareImage(prepared)).resolves.toBe('unsupported');
    expect(lib.shares).toEqual([]);
  });

  it('phones share the image as a PNG', async () => {
    const share = await native('ios');
    const prepared = await share.prepare(OFFICE);
    await expect(share.shareImage(prepared)).resolves.toBe('shared');
    expect(lib.shares).toEqual([
      {
        uri: 'fixture-cache/share-o1.png',
        options: { mimeType: 'image/png', UTI: 'public.png', dialogTitle: OFFICE.title },
      },
    ]);

    lib.share = () => Promise.reject(new Error('fixture sheet failure'));
    await expect(share.shareImage(prepared)).resolves.toBe('failed');

    lib.shares = [];
    await expect(share.shareImage({ ...prepared, hasImage: false })).resolves.toBe('unsupported');
    await expect(share.shareImage(await share.prepare(LINK))).resolves.toBe('unsupported');
    expect(lib.shares).toEqual([]);
  });

  it('phones cannot download', async () => {
    const share = await native('android');
    expect(share.downloadSupported).toBe(false);
    await expect(share.downloadImage(await share.prepare(OFFICE))).resolves.toBe('unsupported');
  });

  it('release deletes the file and is safe twice', async () => {
    const share = await native('ios');
    const prepared = await share.prepare(OFFICE);
    expect(lib.files.has('share-o1.png')).toBe(true);
    share.release(prepared);
    share.release(prepared);
    expect(lib.deleted).toEqual(['share-o1.png']);
    expect(lib.files.has('share-o1.png')).toBe(false);
    // Released: nothing is shared after release.
    await expect(share.shareImage(prepared)).resolves.toBe('unsupported');
    expect(lib.shares).toEqual([]);
  });

  it('release deletes the file, also after a late download', async () => {
    let land: () => void = () => undefined;
    lib.download = () =>
      new Promise<void>((resolve) => {
        land = resolve;
      });
    const share = await native('ios');
    const pending = share.prepare(OFFICE);
    await Promise.resolve();
    expect(lib.downloads).toHaveLength(1);
    // Released while its download is in flight: the module holds only the id.
    share.release({ id: 'share-1', request: OFFICE, hasImage: false });
    land();
    const prepared = await pending;
    expect(prepared.id).toBe('share-1');
    expect(prepared.hasImage).toBe(false);
    expect(lib.deleted).toEqual(['share-o1.png']);
    expect(lib.files.has('share-o1.png')).toBe(false);
  });

  it.each([
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ] as const)(
    'isolates overlapping downloads (finish %i first, release %i first)',
    async (first, releaseFirst) => {
      const share = await native('ios');
      const finish: (() => void)[] = [];
      lib.download = () => new Promise<void>((resolve) => finish.push(resolve));
      const pending = [share.prepare(OFFICE), share.prepare(OFFICE)] as const;
      expect(lib.downloads[0]?.name).not.toBe(lib.downloads[1]?.name);
      finish[first]?.();
      const ready = await pending[first];
      if (releaseFirst === first) share.release(ready);
      const other = first === 0 ? 1 : 0;
      finish[other]?.();
      const later = await pending[other];
      if (releaseFirst === other) share.release(later);
      const remaining = releaseFirst === first ? later : ready;
      const name = lib.downloads[1 - releaseFirst]?.name;
      expect([...lib.files]).toEqual([name]);
      await expect(share.shareImage(remaining)).resolves.toBe('shared');
      expect(lib.shares[0]?.uri).toBe('fixture-cache/' + String(name));
      share.release(remaining);
      expect(lib.files.size).toBe(0);
    },
  );

  it('a newer prepare of the same office keeps its file when an older one is released', async () => {
    const share = await native('ios');
    const older = await share.prepare(OFFICE);
    const newer = await share.prepare(OFFICE);
    share.release(older);
    expect(lib.files.has('share-o1.png')).toBe(true);
    await expect(share.shareImage(newer)).resolves.toBe('shared');
    share.release(newer);
    expect(lib.files.has('share-o1.png')).toBe(false);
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

describe('the web and the office image', () => {
  function pngResponse(status = 200): Response {
    return new Response(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), {
      status,
    });
  }

  it('the web fetches the image without credentials', async () => {
    vi.stubGlobal('navigator', {});
    fetchSpy.mockResolvedValueOnce(pngResponse());
    const share = await web();
    const prepared = await share.prepare(OFFICE);
    expect(prepared).toMatchObject({ request: OFFICE, hasImage: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(IMAGE_PATH, { credentials: 'omit' });

    fetchSpy.mockResolvedValueOnce(pngResponse(404));
    await expect(share.prepare(OFFICE)).resolves.toMatchObject({ hasImage: false });
    fetchSpy.mockRejectedValueOnce(new TypeError('fixture network failure'));
    await expect(share.prepare(OFFICE)).resolves.toMatchObject({ hasImage: false });
  });

  it('the web shares the file synchronously', async () => {
    const shared: unknown[] = [];
    const shareCall = vi.fn((data: unknown) => {
      shared.push(data);
      return Promise.resolve();
    });
    vi.stubGlobal('navigator', { share: shareCall, canShare: () => true });
    fetchSpy.mockResolvedValueOnce(pngResponse());
    const share = await web();
    const prepared = await share.prepare(OFFICE);

    const pending = share.shareImage(prepared);
    // Called before any microtask runs: the tap's activation is still live.
    expect(shareCall).toHaveBeenCalledTimes(1);
    const [data] = shared as [{ files: File[]; url: string; title: string }];
    expect(data.url).toBe(OFFICE.url);
    expect(data.title).toBe(OFFICE.title);
    expect(data.files).toHaveLength(1);
    expect(data.files[0]?.name).toBe('office.png');
    expect(data.files[0]?.type).toBe('image/png');
    await expect(pending).resolves.toBe('shared');
  });

  it('the web without canShare for files, and a cancel', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(pngResponse()));
    vi.stubGlobal('navigator', { share: () => Promise.resolve() });
    let share = await web();
    await expect(share.shareImage(await share.prepare(OFFICE))).resolves.toBe('unsupported');

    vi.stubGlobal('navigator', { share: () => Promise.resolve(), canShare: () => false });
    share = await web();
    await expect(share.shareImage(await share.prepare(OFFICE))).resolves.toBe('unsupported');

    vi.stubGlobal('navigator', {
      share: () => Promise.reject(new DOMException('fixture', 'AbortError')),
      canShare: () => true,
    });
    share = await web();
    const prepared = await share.prepare(OFFICE);
    await expect(share.shareImage(prepared)).resolves.toBe('cancelled');
    await expect(share.shareImage({ ...prepared, hasImage: false })).resolves.toBe('unsupported');
  });

  it('the web downloads office.png', async () => {
    vi.stubGlobal('navigator', {});
    const { clicked } = stubDocument();
    const created: unknown[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      created.push(blob);
      return 'blob:fixture-1';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revoked.push(url);
    });
    fetchSpy.mockResolvedValueOnce(pngResponse());
    const share = await web();
    expect(share.downloadSupported).toBe(true);
    const prepared = await share.prepare(OFFICE);

    await expect(share.downloadImage(prepared)).resolves.toBe('downloaded');
    expect(clicked).toEqual([{ href: 'blob:fixture-1', download: 'office.png', rel: 'noopener' }]);
    expect(created).toHaveLength(1);

    share.release(prepared);
    share.release(prepared);
    expect(revoked).toEqual(['blob:fixture-1']);
    // Released: the file is gone.
    await expect(share.downloadImage(prepared)).resolves.toBe('unsupported');
    expect(clicked).toHaveLength(1);
  });

  it('a web image released while its fetch is in flight is dropped', async () => {
    vi.stubGlobal('navigator', { share: () => Promise.resolve(), canShare: () => true });
    let land: (response: Response) => void = () => undefined;
    fetchSpy.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        land = resolve;
      }),
    );
    vi.resetModules();
    const module = await vi.importActual<typeof WebIndex>('./index.web');
    const ids: string[] = [];
    vi.spyOn(await import('@citizenrun/shared'), 'newId').mockImplementation(() => {
      const id = `fixture-${String(ids.length)}`;
      ids.push(id);
      return id;
    });
    const pending = module.share.prepare(OFFICE);
    module.share.release({ id: ids[0] ?? '', request: OFFICE, hasImage: false });
    land(pngResponse());
    await expect(pending).resolves.toMatchObject({ hasImage: false });
  });

  it('words go to the clipboard, or the caller hears that they did not', async () => {
    const written: string[] = [];
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    await expect((await web()).copyText('A line')).resolves.toBe(true);
    expect(written).toEqual(['A line']);
    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.reject(new Error('refused')) },
    });
    await expect((await web()).copyText('A line')).resolves.toBe(false);
    vi.stubGlobal('navigator', {});
    await expect((await web()).copyText('A line')).resolves.toBe(false);
    await expect((await native('ios')).copyText('A line')).resolves.toBe(true);
    expect(rn.copied).toEqual(['A line']);
    rn.hasClipboard = false;
    await expect((await native('android')).copyText('A line')).resolves.toBe(false);
    rn.hasClipboard = true;
  });
});

describe('a file from a chat', () => {
  const URL_OF_FILE = 'https://media.example.test/chat/agenda?signature=fixture';
  const FILE = { url: URL_OF_FILE, fileName: 'Agenda.pdf', mimeType: 'application/pdf' };

  it('on an iPhone goes to the system sheet, and no copy stays', async () => {
    const share = await native('ios');
    await expect(share.saveFile(FILE)).resolves.toBe('saved');
    expect(lib.downloads).toEqual([
      { url: URL_OF_FILE, name: expect.stringMatching(/chat-files\/.*\/Agenda\.pdf$/) as string },
    ]);
    expect(lib.shares).toMatchObject([
      {
        uri: expect.stringMatching(/Agenda\.pdf$/) as string,
        options: { mimeType: 'application/pdf' },
      },
    ]);
    expect(lib.files.size).toBe(0);
  });

  it('on Android the other app may read it for a minute, and it goes with the session', async () => {
    vi.useFakeTimers();
    try {
      const share = await native('android');
      await share.saveFile(FILE);
      expect(lib.files.size).toBe(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(lib.files.size).toBe(0);
      await share.saveFile(FILE);
      const { endSession } = await import('@/lib/session-generation');
      endSession();
      expect(lib.files.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a name cannot lead out of its folder', async () => {
    const share = await native('ios');
    await share.saveFile({ ...FILE, fileName: '../../secrets.pdf' });
    expect(lib.downloads[0]?.name).toMatch(/chat-files\/[^/]+\/-..-secrets\.pdf$/);
  });

  it('in a browser it is a download of the page itself, which no blocker of windows stops', async () => {
    const { clicked } = stubDocument();
    const opened = vi.fn();
    vi.stubGlobal('window', { open: opened });
    const share = await web();
    await expect(share.saveFile(FILE)).resolves.toBe('saved');
    expect(clicked).toEqual([{ href: URL_OF_FILE, download: 'Agenda.pdf', rel: 'noopener' }]);
    expect(opened).not.toHaveBeenCalled();
    await expect(share.saveFile({ ...FILE, url: 'javascript:alert(1)' })).resolves.toBe('failed');
    expect(clicked).toHaveLength(1);
  });

  it('says so where it did not work, and leaves nothing behind', async () => {
    const share = await native('ios');
    lib.share = () => Promise.reject(new Error('fixture'));
    await expect(share.saveFile(FILE)).resolves.toBe('failed');
    expect(lib.files.size).toBe(0);
    lib.download = () => Promise.reject(new Error('fixture'));
    await expect(share.saveFile(FILE)).resolves.toBe('failed');
    lib.downloads = [];
    await expect(share.saveFile({ ...FILE, url: 'javascript:alert(1)' })).resolves.toBe('failed');
    expect(lib.downloads).toEqual([]);
  });
});

describe('saving a file that this device has opened', () => {
  const OPENED = 'fixture-cache/opened/1';
  const opened = () => ({
    uri: OPENED,
    fileName: 'Agenda.pdf',
    mimeType: 'application/pdf',
    release: vi.fn(),
  });

  it('there is one readable copy at any time, and none after the sheet of an iPhone', async () => {
    const share = await native('ios');
    lib.files.add(OPENED);
    const file = opened();
    lib.share = () => {
      expect([...lib.files]).toEqual([
        expect.stringMatching(/chat-files\/.*\/Agenda\.pdf$/) as string,
      ]);
      expect(file.release).toHaveBeenCalledOnce();
      return Promise.resolve();
    };
    await expect(share.saveOpened(file)).resolves.toBe('saved');
    expect(lib.shares).toHaveLength(1);
    expect(lib.files.size).toBe(0);
    expect(file.release).toHaveBeenCalledOnce();
    expect(lib.downloads).toEqual([]);
  });

  it('releases it once where it could not be handed over', async () => {
    const share = await native('android');
    lib.files.add(OPENED);
    lib.move = () => Promise.reject(new Error('fixture'));
    const file = opened();
    await expect(share.saveOpened(file)).resolves.toBe('failed');
    expect(file.release).toHaveBeenCalledOnce();
    expect(lib.shares).toEqual([]);
  });

  it('what an ended process left goes as the app starts', async () => {
    lib.files.add('fixture-cache/chat-files/before/Agenda.pdf');
    await native('android');
    expect(lib.files.size).toBe(0);
  });

  it('in a browser stays until the download has read it, and is nothing but a file of the page', async () => {
    vi.useFakeTimers();
    try {
      const { clicked } = stubDocument();
      const share = await web();
      const file = { ...opened(), uri: 'blob:fixture' };
      await expect(share.saveOpened(file)).resolves.toBe('saved');
      expect(clicked).toEqual([{ href: 'blob:fixture', download: 'Agenda.pdf', rel: 'noopener' }]);
      expect(file.release).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(file.release).toHaveBeenCalledOnce();
      const other = { ...opened(), uri: 'https://example.test/a' };
      await expect(share.saveOpened(other)).resolves.toBe('failed');
      expect(other.release).toHaveBeenCalledOnce();
      expect(clicked).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
