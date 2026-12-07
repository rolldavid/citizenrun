import { PHOTO_MAX_BYTES } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import webSource from './index.web.ts?raw';
import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { CropRect, PickedPhoto, PickedVideo } from './types';
import { readVideoMetadata } from './web-media';

type Op = [string, ...unknown[]];

/** The manipulator's chain recorder and the scripted file sizes of each saved output. */
const lab = vi.hoisted(() => ({
  ops: [] as Op[],
  renderFails: false,
  saveFails: false,
  saves: 0,
  scheme: 'file:///cache/',
  sizes: [] as number[],
  sizeOf: new Map<string, number>(),
  deleted: [] as string[],
  released: [] as string[],
}));

vi.mock('expo-image-manipulator', () => {
  function manipulate(uri: string): unknown {
    lab.ops.push(['manipulate', uri]);
    const context = {
      release() {
        lab.released.push('context');
      },
      crop(rect: unknown) {
        lab.ops.push(['crop', rect]);
        return context;
      },
      resize(size: unknown) {
        lab.ops.push(['resize', size]);
        return context;
      },
      renderAsync() {
        lab.ops.push(['renderAsync']);
        if (lab.renderFails) {
          return Promise.reject(new Error('fixture decode failure'));
        }
        return Promise.resolve({
          release() {
            lab.released.push('image');
          },
          saveAsync(options: unknown) {
            lab.ops.push(['saveAsync', options]);
            if (lab.saveFails) {
              return Promise.reject(new Error('fixture encode failure'));
            }
            lab.saves += 1;
            const uri = `${lab.scheme}fixture-out-${String(lab.saves)}.jpg`;
            lab.sizeOf.set(uri, lab.sizes[lab.saves - 1] ?? 400_000);
            return Promise.resolve({ uri, width: 1080, height: 1080 });
          },
        });
      },
    };
    return context;
  }
  return {
    SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
    ImageManipulator: { manipulate },
  };
});

vi.mock('expo-file-system', () => {
  class File {
    readonly uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists(): boolean {
      return lab.sizeOf.has(this.uri) && !lab.deleted.includes(this.uri);
    }
    get size(): number | null {
      return lab.sizeOf.get(this.uri) ?? null;
    }
    delete(): void {
      lab.deleted.push(this.uri);
    }
  }
  return { File };
});

/** The compressor's recorder and its scripted answers. */
const comp = vi.hoisted(() => ({
  compressCalls: [] as [string, Record<string, unknown>][],
  cancelled: [] as string[],
  metaOf: new Map<string, { width: number; height: number; duration: number }>(),
  metaFails: false,
  /** The next compress answer: a URI, or an error. */
  answer: (): Promise<string> => Promise.resolve('file:///cache/fixture-compressed.mp4'),
  progress: [] as number[],
}));

vi.mock('react-native-compressor', () => ({
  Video: {
    compress: (
      uri: string,
      options: Record<string, unknown> & { getCancellationId?: (id: string) => void },
      onProgress?: (progress: number) => void,
    ): Promise<string> => {
      comp.compressCalls.push([uri, options]);
      options.getCancellationId?.('fixture-cancellation');
      for (const step of comp.progress) {
        onProgress?.(step);
      }
      return comp.answer();
    },
    cancelCompression: (id: string): void => {
      comp.cancelled.push(id);
    },
  },
  getVideoMetaData: (uri: string): Promise<unknown> => {
    const meta = comp.metaOf.get(uri);
    if (comp.metaFails || meta === undefined) {
      return Promise.reject(new Error('fixture metadata failure'));
    }
    return Promise.resolve({ ...meta, extension: 'mp4', size: 0 });
  },
}));

vi.mock('./web-media', () => ({ readVideoMetadata: vi.fn(), measureImage: vi.fn() }));

vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: vi.fn(),
  getMediaLibraryPermissionsAsync: vi.fn(),
}));

const LANDSCAPE: PickedPhoto = {
  kind: 'photo',
  previewUri: 'file:///picker/fixture-landscape.heic',
  width: 2000,
  height: 1500,
  mimeType: 'image/heic',
  fileSize: 3_000_000,
};
const CENTRED_SQUARE: CropRect = { originX: 250, originY: 0, width: 1500, height: 1500 };

const COMPRESSED = 'file:///cache/fixture-compressed.mp4';

const CLIP: PickedVideo = {
  kind: 'video',
  previewUri: 'file:///picker/fixture-clip.mov',
  width: 1920,
  height: 1080,
  durationMs: 59_400,
  mimeType: 'video/quicktime',
  fileSize: 80_000_000,
};

function videoOptions(signal: AbortSignal = new AbortController().signal): {
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
  progress: number[];
} {
  const progress: number[] = [];
  return { onProgress: (fraction) => progress.push(fraction), signal, progress };
}

/** The compressor writes its output: its size on disk and what its metadata reports. */
function compressedAs(size: number, meta = { width: 1280, height: 720, duration: 59.4 }): void {
  lab.sizeOf.set(COMPRESSED, size);
  comp.metaOf.set(COMPRESSED, meta);
}

beforeEach(() => {
  comp.compressCalls = [];
  comp.cancelled = [];
  comp.metaOf.clear();
  comp.metaFails = false;
  comp.answer = () => Promise.resolve(COMPRESSED);
  comp.progress = [];
  vi.mocked(readVideoMetadata).mockReset();
  lab.ops = [];
  lab.renderFails = false;
  lab.saveFails = false;
  lab.saves = 0;
  lab.scheme = 'file:///cache/';
  lab.sizes = [];
  lab.sizeOf.clear();
  lab.deleted = [];
  lab.released = [];
});

async function nativeUpload(): Promise<(typeof NativeIndex)['upload']> {
  vi.resetModules();
  return (await vi.importActual<typeof NativeIndex>('./index.native')).upload;
}

describe('preparePhoto on phones', () => {
  it('crop, resize, JPEG', async () => {
    const upload = await nativeUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(lab.ops).toEqual([
      ['manipulate', LANDSCAPE.previewUri],
      ['crop', CENTRED_SQUARE],
      ['resize', { width: 1080 }],
      ['renderAsync'],
      ['saveAsync', { format: 'jpeg', compress: 0.85 }],
    ]);
    expect(outcome).toEqual({
      kind: 'ready',
      file: {
        kind: 'photo',
        contentType: 'image/jpeg',
        size: 400_000,
        width: 1080,
        height: 1080,
        durationMs: null,
        previewUri: 'file:///cache/fixture-out-1.jpg',
      },
    });
  });

  it('never enlarged', async () => {
    const upload = await nativeUpload();
    await upload.preparePhoto({ ...LANDSCAPE, width: 600, height: 450 }, { crop: null });
    expect(lab.ops.filter(([op]) => op === 'crop')).toEqual([]);
    expect(lab.ops).toContainEqual(['resize', { width: 600 }]);

    lab.ops = [];
    await upload.preparePhoto(LANDSCAPE, {
      crop: { originX: 0, originY: 0, width: 800, height: 800 },
    });
    expect(lab.ops).toContainEqual(['resize', { width: 800 }]);
  });

  it('retry at 0.7', async () => {
    lab.sizes = [9_000_000, 7_000_000];
    const upload = await nativeUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(lab.ops.filter(([op]) => op === 'saveAsync')).toEqual([
      ['saveAsync', { format: 'jpeg', compress: 0.85 }],
      ['saveAsync', { format: 'jpeg', compress: 0.7 }],
    ]);
    expect(lab.deleted).toEqual(['file:///cache/fixture-out-1.jpg']);
    expect(outcome).toMatchObject({
      kind: 'ready',
      file: { size: 7_000_000, previewUri: 'file:///cache/fixture-out-2.jpg' },
    });
  });

  it('too large', async () => {
    lab.sizes = [PHOTO_MAX_BYTES + 1, PHOTO_MAX_BYTES + 1];
    const upload = await nativeUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(outcome).toEqual({ kind: 'rejected', reason: 'photo_too_large' });
    expect(lab.deleted).toEqual([
      'file:///cache/fixture-out-1.jpg',
      'file:///cache/fixture-out-2.jpg',
    ]);
  });

  it('exactly the limit is kept', async () => {
    lab.sizes = [PHOTO_MAX_BYTES];
    const upload = await nativeUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(outcome).toMatchObject({ kind: 'ready', file: { size: PHOTO_MAX_BYTES } });
    expect(lab.saves).toBe(1);
  });

  it('cannot decode', async () => {
    lab.renderFails = true;
    const upload = await nativeUpload();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual({
      kind: 'rejected',
      reason: 'unsupported_format',
    });
  });

  it('cannot encode', async () => {
    lab.saveFails = true;
    const upload = await nativeUpload();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual({
      kind: 'failed',
      code: 'upload.encode_failed',
    });
  });

  it('release deletes only what preparing wrote, once', async () => {
    const upload = await nativeUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    if (outcome.kind !== 'ready') {
      throw new Error('the fixture photo was not prepared');
    }
    upload.release([LANDSCAPE, outcome.file]);
    upload.release([LANDSCAPE, outcome.file]);
    expect(lab.deleted).toEqual([outcome.file.previewUri]);
  });
});

describe('preparePhoto on the web', () => {
  let revoked: string[] = [];

  beforeEach(() => {
    lab.scheme = 'blob:fixture/';
    vi.stubGlobal(
      'fetch',
      vi.fn((uri: string) =>
        Promise.resolve(new Response(new Uint8Array(lab.sizeOf.get(uri) ?? 0))),
      ),
    );
    revoked = [];
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((uri: string) => {
      revoked.push(uri);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function webUpload(): Promise<(typeof WebIndex)['upload']> {
    vi.resetModules();
    return (await vi.importActual<typeof WebIndex>('./index.web')).upload;
  }

  it('the same chain, measured from the blob', async () => {
    lab.sizes = [9_000_000, 7_000_000];
    const upload = await webUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(lab.ops).toEqual([
      ['manipulate', LANDSCAPE.previewUri],
      ['crop', CENTRED_SQUARE],
      ['resize', { width: 1080 }],
      ['renderAsync'],
      ['saveAsync', { format: 'jpeg', compress: 0.85 }],
      ['saveAsync', { format: 'jpeg', compress: 0.7 }],
    ]);
    expect(revoked).toEqual(['blob:fixture/fixture-out-1.jpg']);
    expect(outcome).toMatchObject({
      kind: 'ready',
      file: { size: 7_000_000, previewUri: 'blob:fixture/fixture-out-2.jpg' },
    });

    if (outcome.kind === 'ready') {
      upload.release([outcome.file]);
      upload.release([outcome.file]);
    }
    expect(revoked).toEqual(['blob:fixture/fixture-out-1.jpg', 'blob:fixture/fixture-out-2.jpg']);
  });

  it('too large on the web', async () => {
    lab.sizes = [PHOTO_MAX_BYTES + 1, PHOTO_MAX_BYTES + 1];
    const upload = await webUpload();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual({
      kind: 'rejected',
      reason: 'photo_too_large',
    });
    expect(revoked).toEqual(['blob:fixture/fixture-out-1.jpg', 'blob:fixture/fixture-out-2.jpg']);
  });

  it('cannot decode on the web', async () => {
    lab.renderFails = true;
    const upload = await webUpload();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual({
      kind: 'rejected',
      reason: 'unsupported_format',
    });
  });

  it('releases the rendered image and its context, whatever the outcome', async () => {
    const upload = await webUpload();
    await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(lab.released.sort()).toEqual(['context', 'image']);

    lab.released = [];
    lab.sizes = [PHOTO_MAX_BYTES + 1, PHOTO_MAX_BYTES + 1];
    lab.saves = 0;
    await upload.preparePhoto(LANDSCAPE, { crop: null });
    expect(lab.released.sort()).toEqual(['context', 'image']);

    lab.released = [];
    lab.saveFails = true;
    await upload.preparePhoto(LANDSCAPE, { crop: null });
    expect(lab.released.sort()).toEqual(['context', 'image']);

    lab.released = [];
    lab.renderFails = true;
    await upload.preparePhoto(LANDSCAPE, { crop: null });
    expect(lab.released).toEqual(['context']);
  });

  it('web loads the manipulator on demand', () => {
    expect(webSource).toContain("import('expo-image-manipulator')");
    expect(webSource).not.toContain("from 'expo-image-manipulator'");
  });
});

describe('prepareVideo on phones', () => {
  it('a long clip is refused before compression', async () => {
    const upload = await nativeUpload();
    await expect(
      upload.prepareVideo({ ...CLIP, durationMs: 60_001 }, videoOptions()),
    ).resolves.toEqual({ kind: 'rejected', reason: 'video_too_long' });
    expect(comp.compressCalls).toEqual([]);
  });

  it('sixty seconds is allowed', async () => {
    compressedAs(19_000_000);
    const upload = await nativeUpload();
    await upload.prepareVideo({ ...CLIP, durationMs: 60_000 }, videoOptions());
    expect(comp.compressCalls).toHaveLength(1);
  });

  it("compressor settings are D-176's", async () => {
    compressedAs(19_000_000);
    const upload = await nativeUpload();
    await upload.prepareVideo(CLIP, videoOptions());
    const [uri, options] = comp.compressCalls[0] ?? ['', {}];
    expect(uri).toBe(CLIP.previewUri);
    const { getCancellationId, ...settings } = options;
    expect(settings).toStrictEqual({
      compressionMethod: 'manual',
      maxSize: 1280,
      bitrate: 2500000,
      preserveMetadata: false,
    });
    expect(typeof getCancellationId).toBe('function');
  });

  it('duration read when the picker gave none', async () => {
    comp.metaOf.set(CLIP.previewUri, { width: 1920, height: 1080, duration: 61 });
    const upload = await nativeUpload();
    await expect(
      upload.prepareVideo({ ...CLIP, durationMs: null }, videoOptions()),
    ).resolves.toEqual({ kind: 'rejected', reason: 'video_too_long' });
    expect(comp.compressCalls).toEqual([]);

    // A length that cannot be read fails before any work.
    comp.metaFails = true;
    await expect(
      upload.prepareVideo({ ...CLIP, durationMs: null }, videoOptions()),
    ).resolves.toEqual({ kind: 'failed', code: 'upload.decode_failed' });
    expect(comp.compressCalls).toEqual([]);
  });

  it('progress is forwarded', async () => {
    compressedAs(19_000_000);
    comp.progress = [0.25, 1];
    const upload = await nativeUpload();
    const options = videoOptions();
    await upload.prepareVideo(CLIP, options);
    expect(options.progress).toEqual([0.25, 1]);
  });

  it('output too large', async () => {
    compressedAs(62_914_561);
    const upload = await nativeUpload();
    await expect(upload.prepareVideo(CLIP, videoOptions())).resolves.toEqual({
      kind: 'rejected',
      reason: 'video_too_large',
    });
    expect(lab.deleted).toEqual([COMPRESSED]);
  });

  it('ready video', async () => {
    compressedAs(19_000_000);
    const upload = await nativeUpload();
    await expect(upload.prepareVideo(CLIP, videoOptions())).resolves.toEqual({
      kind: 'ready',
      file: {
        kind: 'video',
        contentType: 'video/mp4',
        size: 19_000_000,
        width: 1280,
        height: 720,
        durationMs: 59400,
        previewUri: COMPRESSED,
      },
    });
    expect(lab.deleted).toEqual([]);
  });

  it('abort cancels', async () => {
    compressedAs(19_000_000);
    const controller = new AbortController();
    let finish: (uri: string) => void = () => undefined;
    comp.answer = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const upload = await nativeUpload();
    const pending = upload.prepareVideo(CLIP, videoOptions(controller.signal));
    await vi.waitFor(() => {
      expect(comp.compressCalls).toHaveLength(1);
    });
    controller.abort();
    expect(comp.cancelled).toEqual(['fixture-cancellation']);
    // The compressor hands back what it wrote before it stopped.
    finish(COMPRESSED);
    await expect(pending).resolves.toEqual({ kind: 'cancelled' });
    expect(lab.deleted).toEqual([COMPRESSED]);

    // A signal aborted before the call does no work.
    comp.compressCalls = [];
    await expect(upload.prepareVideo(CLIP, videoOptions(controller.signal))).resolves.toEqual({
      kind: 'cancelled',
    });
    expect(comp.compressCalls).toEqual([]);
  });

  it('compressor failure', async () => {
    comp.answer = () => Promise.reject(new Error('fixture compressor failure'));
    const upload = await nativeUpload();
    await expect(upload.prepareVideo(CLIP, videoOptions())).resolves.toEqual({
      kind: 'failed',
      code: 'upload.compress_failed',
    });
  });

  it('release deletes what the module wrote', async () => {
    compressedAs(19_000_000);
    const upload = await nativeUpload();
    const outcome = await upload.prepareVideo(CLIP, videoOptions());
    if (outcome.kind !== 'ready') {
      throw new Error('the fixture video was not prepared');
    }
    upload.release([CLIP, outcome.file]);
    expect(lab.deleted).toEqual([COMPRESSED]);
    expect(() => {
      upload.release([CLIP, outcome.file]);
    }).not.toThrow();
    expect(lab.deleted).toEqual([COMPRESSED]);
  });
});

describe('prepareVideo on the web', () => {
  const metadata = vi.mocked(readVideoMetadata);

  async function webWith(file: File, previewUri: string): Promise<(typeof WebIndex)['upload']> {
    vi.resetModules();
    const { upload } = await vi.importActual<typeof WebIndex>('./index.web');
    const { launchImageLibraryAsync } = await import('expo-image-picker');
    vi.mocked(launchImageLibraryAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [
        { uri: previewUri, width: 1280, height: 720, type: 'video', duration: 20_000, file },
      ],
    });
    await upload.pickPostMedia();
    return upload;
  }

  /** A file whose size is `size` without holding its bytes. */
  function sizedFile(size: number, type: string): File {
    const file = new File(['x'], 'fixture-clip', { type });
    Object.defineProperty(file, 'size', { value: size });
    return file;
  }

  const WEB_CLIP: PickedVideo = {
    ...CLIP,
    previewUri: 'blob:fixture/clip',
    width: 1280,
    height: 720,
    durationMs: 20_000,
  };

  it('web sends the file as it is', async () => {
    const upload = await webWith(sizedFile(30_000_000, 'video/quicktime'), WEB_CLIP.previewUri);
    const options = videoOptions();
    await expect(upload.prepareVideo(WEB_CLIP, options)).resolves.toEqual({
      kind: 'ready',
      file: {
        kind: 'video',
        contentType: 'video/quicktime',
        size: 30_000_000,
        width: 1280,
        height: 720,
        durationMs: 20000,
        previewUri: WEB_CLIP.previewUri,
      },
    });
    expect(options.progress).toEqual([1]);
    expect(comp.compressCalls).toEqual([]);
    expect(webSource).not.toContain('react-native-compressor');
  });

  it('web limits', async () => {
    let upload = await webWith(sizedFile(1_000, 'image/gif'), WEB_CLIP.previewUri);
    await expect(upload.prepareVideo(WEB_CLIP, videoOptions())).resolves.toEqual({
      kind: 'rejected',
      reason: 'unsupported_format',
    });

    upload = await webWith(sizedFile(262_144_001, 'video/mp4'), WEB_CLIP.previewUri);
    await expect(upload.prepareVideo(WEB_CLIP, videoOptions())).resolves.toEqual({
      kind: 'rejected',
      reason: 'video_too_large',
    });

    const unknownLength: PickedVideo = { ...WEB_CLIP, durationMs: null };
    upload = await webWith(sizedFile(5_000_000, 'video/webm'), WEB_CLIP.previewUri);
    metadata.mockResolvedValue({ width: 1280, height: 720, durationMs: 61_000 });
    await expect(upload.prepareVideo(unknownLength, videoOptions())).resolves.toEqual({
      kind: 'rejected',
      reason: 'video_too_long',
    });

    // A length the browser cannot read is sent, and the worker's probe decides.
    metadata.mockResolvedValue(null);
    await expect(upload.prepareVideo(unknownLength, videoOptions())).resolves.toMatchObject({
      kind: 'ready',
      file: { contentType: 'video/webm', durationMs: null },
    });
  });

  it('a file the module does not hold, and an aborted signal', async () => {
    const upload = await webWith(sizedFile(5_000_000, 'video/mp4'), WEB_CLIP.previewUri);
    await expect(
      upload.prepareVideo({ ...WEB_CLIP, previewUri: 'blob:fixture/unknown' }, videoOptions()),
    ).resolves.toEqual({ kind: 'failed', code: 'upload.file_missing' });
    const controller = new AbortController();
    controller.abort();
    await expect(upload.prepareVideo(WEB_CLIP, videoOptions(controller.signal))).resolves.toEqual({
      kind: 'cancelled',
    });
  });
});
