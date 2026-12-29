import type { UploadTicket } from '@citizenrun/shared';
import {
  PermissionStatus,
  getMediaLibraryPermissionsAsync,
  launchImageLibraryAsync,
} from 'expo-image-picker';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { assetToPicked, classifyPicked } from './selection';
import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { PickedPhoto, PickedVideo, PreparedFile, UploadModule } from './types';
import { readVideoMetadata } from './web-media';

vi.mock('expo-image-picker', () => ({
  PermissionStatus: { GRANTED: 'granted', UNDETERMINED: 'undetermined', DENIED: 'denied' },
  launchImageLibraryAsync: vi.fn(),
  getMediaLibraryPermissionsAsync: vi.fn(),
}));
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: { manipulate: vi.fn() },
}));
vi.mock('react-native-compressor', () => ({
  Video: { compress: vi.fn(), cancelCompression: vi.fn() },
  getVideoMetaData: vi.fn(),
}));
vi.mock('./web-media', () => ({
  readVideoMetadata: vi.fn(),
  measureImage: vi.fn(),
}));
/** The system's file picker, and what was deleted. */
const disk = vi.hoisted(() => ({
  os: 'ios',
  asked: [] as unknown[],
  answer: (): Promise<unknown> => Promise.resolve({ canceled: true }),
  deleted: [] as string[],
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return disk.os;
    },
  },
}));
vi.mock('expo-file-system', () => {
  class File {
    readonly exists = true;
    readonly size = 1;
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    delete(): void {
      disk.deleted.push(this.uri);
    }
    static pickFileAsync(options: unknown): Promise<unknown> {
      disk.asked.push(options);
      return disk.answer();
    }
  }
  return { File };
});

const pick = vi.mocked(launchImageLibraryAsync);
const videoMetadata = vi.mocked(readVideoMetadata);
const permission = vi.mocked(getMediaLibraryPermissionsAsync);

const PICKED_URI = 'blob:fixture/picked-1';

const ASSET = {
  uri: PICKED_URI,
  width: 3024,
  height: 4032,
  mimeType: 'image/heic',
  fileSize: 2_500_000,
  type: 'image' as const,
  assetId: null,
  fileName: 'fixture.heic',
};

async function load(file: 'native' | 'web'): Promise<UploadModule> {
  vi.resetModules();
  return file === 'native'
    ? (await vi.importActual<typeof NativeIndex>('./index.native')).upload
    : (await vi.importActual<typeof WebIndex>('./index.web')).upload;
}

beforeEach(() => {
  disk.os = 'ios';
  disk.asked = [];
  disk.deleted = [];
  pick.mockReset();
  permission.mockReset();
  videoMetadata.mockReset();
});

function photo(id: string): PickedPhoto {
  return {
    kind: 'photo',
    previewUri: `file:///picker/${id}.jpg`,
    width: 1200,
    height: 1500,
    mimeType: 'image/jpeg',
    fileSize: 300_000,
  };
}

function video(id: string): PickedVideo {
  return {
    kind: 'video',
    previewUri: `file:///picker/${id}.mov`,
    width: 1920,
    height: 1080,
    durationMs: 12_500,
    mimeType: 'video/quicktime',
    fileSize: 20_000_000,
  };
}

describe('classifyPicked', () => {
  it('eleven photos keep ten', () => {
    const photos = Array.from({ length: 11 }, (_, index) => photo(`p${String(index + 1)}`));
    expect(classifyPicked(photos)).toEqual({
      kind: 'picked',
      items: photos.slice(0, 10),
      truncated: true,
    });
  });

  it('ten photos are not truncated', () => {
    const photos = Array.from({ length: 10 }, (_, index) => photo(`p${String(index + 1)}`));
    expect(classifyPicked(photos)).toEqual({ kind: 'picked', items: photos, truncated: false });
  });

  it('one video', () => {
    const clip = video('v1');
    expect(classifyPicked([clip])).toEqual({ kind: 'picked', items: [clip], truncated: false });
  });

  it('a video with photos is mixed', () => {
    expect(classifyPicked([photo('p1'), video('v1'), photo('p2')])).toEqual({
      kind: 'invalid_selection',
      reason: 'mixed',
    });
  });

  it('two videos', () => {
    expect(classifyPicked([video('v1'), video('v2')])).toEqual({
      kind: 'invalid_selection',
      reason: 'several_videos',
    });
  });

  it('nothing chosen', () => {
    expect(classifyPicked([])).toEqual({ kind: 'cancelled' });
  });

  it('assets become media', () => {
    const base = { width: 1080, height: 1350, mimeType: 'image/jpeg', fileSize: 1_000 };
    expect(
      assetToPicked({ ...base, uri: 'file:///picker/v.mp4', type: 'video', duration: 12_500 }),
    ).toEqual({
      kind: 'video',
      previewUri: 'file:///picker/v.mp4',
      width: 1080,
      height: 1350,
      durationMs: 12500,
      mimeType: 'image/jpeg',
      fileSize: 1_000,
    });
    expect(assetToPicked({ ...base, uri: 'file:///picker/i.jpg', type: 'image' }).kind).toBe(
      'photo',
    );
    expect(assetToPicked({ ...base, uri: 'file:///picker/l.heic', type: 'livePhoto' })).toEqual({
      kind: 'photo',
      previewUri: 'file:///picker/l.heic',
      width: 1080,
      height: 1350,
      mimeType: 'image/jpeg',
      fileSize: 1_000,
    });
    // A video whose length was not reported, and an asset with no type.
    expect(
      assetToPicked({ uri: 'file:///picker/v2.mp4', width: 1, height: 1, type: 'video' }),
    ).toMatchObject({ kind: 'video', durationMs: null, mimeType: null, fileSize: null });
    expect(assetToPicked({ uri: 'file:///picker/x', width: 1, height: 1 }).kind).toBe('photo');
  });
});

describe('both files', () => {
  it('export the same members', async () => {
    const native = Object.keys(await load('native')).sort();
    const web = Object.keys(await load('web')).sort();
    expect(native).toEqual(web);
    expect(native).toEqual([
      'capture',
      'captureSupported',
      'dropSupported',
      'getCameraPermission',
      'pickAvatarPhoto',
      'pickFile',
      'pickPostMedia',
      'pickVideo',
      'preparePhoto',
      'prepareVideo',
      'release',
      'requestCameraPermission',
      'send',
      'useFileDrop',
      'videoCompressionSupported',
    ]);
  });
});

describe.each(['native', 'web'] as const)('pickAvatarPhoto (%s)', (file) => {
  it('the avatar picker never crops', async () => {
    pick.mockResolvedValue({ canceled: true, assets: null });
    await (await load(file)).pickAvatarPhoto();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(pick.mock.calls[0]).toStrictEqual([
      { mediaTypes: ['images'], allowsEditing: false, quality: 1, exif: false },
    ]);
  });

  it('cancelled', async () => {
    pick.mockResolvedValue({ canceled: true, assets: null });
    await expect((await load(file)).pickAvatarPhoto()).resolves.toEqual({ kind: 'cancelled' });
  });

  it('one photo', async () => {
    pick.mockResolvedValue({ canceled: false, assets: [ASSET] });
    await expect((await load(file)).pickAvatarPhoto()).resolves.toEqual({
      kind: 'picked',
      items: [
        {
          kind: 'photo',
          previewUri: PICKED_URI,
          width: 3024,
          height: 4032,
          mimeType: 'image/heic',
          fileSize: 2_500_000,
        },
      ],
      truncated: false,
    });
  });

  it('unreported type and size are null', async () => {
    pick.mockResolvedValue({
      canceled: false,
      assets: [{ uri: PICKED_URI, width: 10, height: 20 }],
    });
    await expect((await load(file)).pickAvatarPhoto()).resolves.toMatchObject({
      kind: 'picked',
      items: [{ mimeType: null, fileSize: null }],
    });
  });

  it('picker failure', async () => {
    pick.mockRejectedValue(new Error('fixture picker failure'));
    await expect((await load(file)).pickAvatarPhoto()).resolves.toEqual({
      kind: 'failed',
      code: 'upload.picker_failed',
    });
    expect(permission).not.toHaveBeenCalled();
  });

  it('a missing permission answers denied with its state', async () => {
    pick.mockRejectedValue(
      Object.assign(new Error('fixture'), { code: 'ERR_MISSING_CAMERA_PERMISSION' }),
    );
    permission.mockResolvedValue({
      status: PermissionStatus.DENIED,
      canAskAgain: false,
      granted: false,
      expires: 'never',
    });
    await expect((await load(file)).pickAvatarPhoto()).resolves.toEqual({
      kind: 'denied',
      state: 'blocked',
    });
  });
});

describe('the web picker', () => {
  class FakeFormData {
    readonly entries: [string, unknown][] = [];
    append(name: string, value: unknown): void {
      this.entries.push([name, value]);
    }
  }

  class FakeXhr {
    static made: FakeXhr[] = [];
    readonly upload = { onprogress: null };
    onload: (() => void) | null = null;
    withCredentials = false;
    status = 0;
    body: unknown = null;
    constructor() {
      FakeXhr.made.push(this);
    }
    open(): void {
      // the URL is not what these cases check
    }
    send(body: unknown): void {
      this.body = body;
      this.status = 204;
      this.onload?.();
    }
    abort(): void {
      // never aborted here
    }
  }

  const TICKET: UploadTicket = {
    uploadId: '0b7e4bd8-62a4-4c8e-9a52-5d2f0c1e7a10',
    key: 'avatars/fixture-user/fixture-key.jpg',
    method: 'POST',
    url: 'https://media.example.test/',
    fields: { key: 'avatars/fixture-user/fixture-key.jpg' },
    headers: {},
    maxBytes: 8_388_608,
    expiresAt: '2999-01-01T00:00:00.000Z',
  };

  let revoked: string[] = [];

  beforeEach(() => {
    FakeXhr.made = [];
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    vi.stubGlobal('FormData', FakeFormData);
    revoked = [];
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((uri: string) => {
      revoked.push(uri);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('web keeps the file', async () => {
    const picked = new File(['fixture bytes'], 'fixture.jpg', { type: 'image/jpeg' });
    pick.mockResolvedValue({ canceled: false, assets: [{ ...ASSET, file: picked }] });
    const upload = await load('web');
    const outcome = await upload.pickAvatarPhoto();
    if (outcome.kind !== 'picked' || outcome.items[0] === undefined) {
      throw new Error('the fixture photo was not picked');
    }
    const item = outcome.items[0];
    const asPrepared: PreparedFile = {
      kind: 'photo',
      contentType: 'image/jpeg',
      size: picked.size,
      width: item.width,
      height: item.height,
      durationMs: null,
      previewUri: item.previewUri,
    };
    const signal = new AbortController().signal;

    await expect(
      upload.send(asPrepared, TICKET, { onProgress: () => undefined, signal }),
    ).resolves.toEqual({
      kind: 'sent',
      key: TICKET.key,
    });
    const form = FakeXhr.made[0]?.body as FakeFormData; // the fake FormData stubbed above
    expect(form.entries.at(-1)).toEqual(['file', picked]);

    upload.release([item]);
    expect(revoked).toEqual([PICKED_URI]);
    await expect(
      upload.send(asPrepared, TICKET, { onProgress: () => undefined, signal }),
    ).resolves.toEqual({
      kind: 'failed',
      code: 'upload.file_missing',
    });
    upload.release([item]);
    expect(revoked).toEqual([PICKED_URI]);
  });
});

describe('pickPostMedia', () => {
  it('post picker options', async () => {
    pick.mockResolvedValue({ canceled: true, assets: null });
    const upload = await load('native');
    await expect(upload.pickPostMedia()).resolves.toEqual({ kind: 'cancelled' });
    expect(pick.mock.calls).toStrictEqual([
      [
        {
          mediaTypes: ['images', 'videos'],
          allowsMultipleSelection: true,
          selectionLimit: 10,
          orderedSelection: true,
          quality: 1,
          exif: false,
        },
      ],
    ]);
  });

  it.each(['native', 'web'] as const)('a pick is classified (%s)', async (file) => {
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        { ...ASSET, uri: 'blob:fixture/one' },
        { ...ASSET, uri: 'blob:fixture/two', type: 'video', duration: 4_000 },
      ],
    });
    await expect((await load(file)).pickPostMedia()).resolves.toEqual({
      kind: 'invalid_selection',
      reason: 'mixed',
    });
  });

  it.each(['native', 'web'] as const)('a missing permission or a failure (%s)', async (file) => {
    pick.mockRejectedValueOnce(
      Object.assign(new Error('fixture'), { code: 'ERR_MISSING_MEDIA_LIBRARY_PERMISSION' }),
    );
    permission.mockResolvedValue({
      status: PermissionStatus.DENIED,
      canAskAgain: true,
      granted: false,
      expires: 'never',
    });
    const upload = await load(file);
    await expect(upload.pickPostMedia()).resolves.toEqual({ kind: 'denied', state: 'denied' });
    pick.mockRejectedValueOnce(new Error('fixture picker failure'));
    await expect(upload.pickPostMedia()).resolves.toEqual({
      kind: 'failed',
      code: 'upload.picker_failed',
    });
  });

  describe('on the web', () => {
    class FakeFormData {
      readonly entries: [string, unknown][] = [];
      append(name: string, value: unknown): void {
        this.entries.push([name, value]);
      }
    }

    class FakeXhr {
      static made: FakeXhr[] = [];
      readonly upload = { onprogress: null };
      onload: (() => void) | null = null;
      withCredentials = false;
      status = 0;
      body: unknown = null;
      constructor() {
        FakeXhr.made.push(this);
      }
      open(): void {
        // the URL is not what these cases check
      }
      send(body: unknown): void {
        this.body = body;
        this.status = 204;
        this.onload?.();
      }
      abort(): void {
        // never aborted here
      }
    }

    const TICKET: UploadTicket = {
      uploadId: '0b7e4bd8-62a4-4c8e-9a52-5d2f0c1e7a10',
      key: 'posts/fixture-user/fixture-key.jpg',
      method: 'POST',
      url: 'https://media.example.test/',
      fields: { key: 'posts/fixture-user/fixture-key.jpg' },
      headers: {},
      maxBytes: 8_388_608,
      expiresAt: '2999-01-01T00:00:00.000Z',
    };

    beforeEach(() => {
      FakeXhr.made = [];
      vi.stubGlobal('XMLHttpRequest', FakeXhr);
      vi.stubGlobal('FormData', FakeFormData);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    async function sentFile(upload: UploadModule, previewUri: string): Promise<unknown> {
      const asPrepared: PreparedFile = {
        kind: 'photo',
        contentType: 'image/jpeg',
        size: 1,
        width: 1,
        height: 1,
        durationMs: null,
        previewUri,
      };
      await upload.send(asPrepared, TICKET, {
        onProgress: () => undefined,
        signal: new AbortController().signal,
      });
      const form = FakeXhr.made.at(-1)?.body as FakeFormData | undefined; // the fake FormData stubbed above
      return form?.entries.at(-1)?.[1];
    }

    it('web enforces the limit', async () => {
      const files = Array.from(
        { length: 12 },
        (_, index) => new File([`fixture ${String(index)}`], `p${String(index)}.jpg`),
      );
      pick.mockResolvedValue({
        canceled: false,
        assets: files.map((file, index) => ({
          ...ASSET,
          uri: `blob:fixture/p${String(index)}`,
          file,
        })),
      });
      const upload = await load('web');
      const outcome = await upload.pickPostMedia();
      if (outcome.kind !== 'picked') {
        throw new Error('the fixture photos were not picked');
      }
      expect(outcome.truncated).toBe(true);
      expect(outcome.items.map((item) => item.previewUri)).toEqual(
        files.slice(0, 10).map((_, index) => `blob:fixture/p${String(index)}`),
      );
      // Each picked file is kept against its URI until release.
      expect(await sentFile(upload, 'blob:fixture/p0')).toBe(files[0]);
      expect(await sentFile(upload, 'blob:fixture/p9')).toBe(files[9]);
      expect(videoMetadata).not.toHaveBeenCalled();
    });

    it("web reads a picked video's seconds, and an unknown length as unknown", async () => {
      const file = new File(['fixture video'], 'clip.webm', { type: 'video/webm' });
      const asset = { width: 720, height: 1280, type: 'video' as const, mimeType: file.type, file };
      videoMetadata.mockResolvedValue(null);
      const upload = await load('web');
      for (const [duration, durationMs] of [
        [6.0404, 6040],
        [90, 90_000],
        [Number.POSITIVE_INFINITY, null],
        [Number.NaN, null],
        [0, null],
      ]) {
        const uri = `blob:fixture/clip-${String(duration)}`;
        pick.mockResolvedValue({
          canceled: false,
          assets: [{ ...asset, uri, duration: duration ?? null }],
        });
        expect(await upload.pickPostMedia(), String(duration)).toMatchObject({
          kind: 'picked',
          items: [{ kind: 'video', durationMs }],
        });
      }
    });

    it("web fills a video's size", async () => {
      const file = new File(['fixture video'], 'clip.mp4', { type: 'video/mp4' });
      pick.mockResolvedValue({
        canceled: false,
        assets: [
          {
            uri: 'blob:fixture/clip',
            width: 0,
            height: 0,
            type: 'video',
            mimeType: 'video/mp4',
            file,
          },
        ],
      });
      videoMetadata.mockResolvedValue({ width: 1280, height: 720, durationMs: 9000 });
      const outcome = await (await load('web')).pickPostMedia();
      expect(videoMetadata).toHaveBeenCalledWith(file, 5000);
      expect(outcome).toEqual({
        kind: 'picked',
        items: [
          {
            kind: 'video',
            previewUri: 'blob:fixture/clip',
            width: 1280,
            height: 720,
            durationMs: 9000,
            mimeType: 'video/mp4',
            fileSize: null,
          },
        ],
        truncated: false,
      });

      // Metadata the browser cannot read keeps what the picker said.
      videoMetadata.mockResolvedValue(null);
      const unread = await (await load('web')).pickPostMedia();
      expect(unread).toMatchObject({
        kind: 'picked',
        items: [{ width: 0, height: 0, durationMs: null }],
      });
    });
  });
});

describe.each(['native', 'web'] as const)('pickVideo (%s)', (file) => {
  it('takes one video from the library', async () => {
    pick.mockResolvedValue({
      canceled: false,
      // A browser tells seconds, a phone milliseconds.
      assets: [
        { ...ASSET, uri: 'blob:fixture/clip', type: 'video', duration: file === 'web' ? 4 : 4_000 },
      ],
    });
    await expect((await load(file)).pickVideo()).resolves.toMatchObject({
      kind: 'picked',
      items: [{ kind: 'video', previewUri: 'blob:fixture/clip', durationMs: 4_000 }],
    });
    expect(pick.mock.calls).toEqual([
      [{ mediaTypes: ['videos'], allowsMultipleSelection: false, quality: 1, exif: false }],
    ]);
    pick.mockResolvedValue({ canceled: true, assets: null });
    await expect((await load(file)).pickVideo()).resolves.toEqual({ kind: 'cancelled' });
  });
});

describe('pickFile', () => {
  const TYPES = ['application/pdf', 'text/csv'];

  it.each([
    ['ios', ['file:///copy/agenda.pdf']],
    // Android hands over the document itself, which is not the app's to delete.
    ['android', []],
  ])('on phones the system picker names the file (%s)', async (os, deleted) => {
    disk.os = os;
    disk.answer = () =>
      Promise.resolve({
        canceled: false,
        result: { uri: 'file:///copy/agenda.pdf', name: 'Agenda.pdf', type: '', size: 184_000 },
      });
    const upload = await load('native');
    const outcome = await upload.pickFile(TYPES);
    expect(disk.asked).toEqual([{ mimeTypes: TYPES }]);
    expect(outcome).toEqual({
      kind: 'picked',
      item: {
        kind: 'file',
        previewUri: 'file:///copy/agenda.pdf',
        name: 'Agenda.pdf',
        mimeType: null,
        fileSize: 184_000,
      },
    });
    upload.release([{ previewUri: 'file:///copy/agenda.pdf' }]);
    expect(disk.deleted).toEqual(deleted);
  });

  it('on phones a closed picker is no failure, and a broken one is', async () => {
    disk.answer = () => Promise.resolve({ canceled: true });
    const upload = await load('native');
    await expect(upload.pickFile(TYPES)).resolves.toEqual({ kind: 'cancelled' });
    disk.answer = () => Promise.reject(new Error('fixture picker failure'));
    await expect(upload.pickFile(TYPES)).resolves.toEqual({
      kind: 'failed',
      code: 'upload.picker_failed',
    });
  });

  it("the web opens the browser's dialog inside the press", async () => {
    const heard = new Map<string, () => void>();
    const input = {
      type: '',
      accept: '',
      files: [] as File[],
      clicks: 0,
      addEventListener: (type: string, listener: () => void) => heard.set(type, listener),
      click: () => {
        input.clicks += 1;
      },
    };
    vi.stubGlobal('document', { createElement: () => input });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fixture/agenda');
    const upload = await load('web');
    const chosen = upload.pickFile(TYPES);
    expect(input).toMatchObject({ clicks: 1, type: 'file', accept: 'application/pdf,text/csv' });
    input.files = [new File(['fixture'], 'Agenda.pdf', { type: 'application/pdf' })];
    heard.get('change')?.();
    await expect(chosen).resolves.toEqual({
      kind: 'picked',
      item: {
        kind: 'file',
        previewUri: 'blob:fixture/agenda',
        name: 'Agenda.pdf',
        mimeType: 'application/pdf',
        fileSize: 7,
      },
    });
    const closed = upload.pickFile(TYPES);
    heard.get('cancel')?.();
    await expect(closed).resolves.toEqual({ kind: 'cancelled' });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
