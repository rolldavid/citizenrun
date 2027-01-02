import { PHOTO_MAX_BYTES } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import webSource from './index.web.ts?raw';
import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { CropRect, PickedPhoto, PickedVideo } from './types';
import { readVideoMetadata } from './web-media';
import type * as WebPhoto from './web-photo';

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
  bytesOf: new Map<string, Uint8Array>(),
  closed: 0,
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
    open() {
      const bytes = lab.bytesOf.get(this.uri) ?? new Uint8Array(0);
      let offset = 0;
      return {
        set offset(at: number) {
          offset = at;
        },
        readBytes: (length: number) => Promise.resolve(bytes.slice(offset, offset + length)),
        writeBytes: (part: Uint8Array) => {
          bytes.set(part, offset);
          return Promise.resolve();
        },
        close: () => {
          lab.closed += 1;
        },
      };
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
  createVideoThumbnail: (uri: string): Promise<unknown> =>
    uri === 'file:///cache/fixture-compressed.mp4'
      ? Promise.resolve({ path: 'file:///cache/fixture-frame.jpeg', width: 720, height: 1280 })
      : Promise.reject(new Error('fixture: no frame')),
  getVideoMetaData: (uri: string): Promise<unknown> => {
    const meta = comp.metaOf.get(uri);
    if (comp.metaFails || meta === undefined) {
      return Promise.reject(new Error('fixture metadata failure'));
    }
    return Promise.resolve({ ...meta, extension: 'mp4', size: 0 });
  },
}));

vi.mock('./web-media', () => ({
  readVideoMetadata: vi.fn(),
  measureImage: vi.fn(),
}));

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
  lab.bytesOf.clear();
  lab.closed = 0;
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

/** One canvas of the web: what was drawn on it and how each encode answers. */
type CanvasStub = {
  width: number;
  height: number;
  getContext: () => unknown;
  toBlob: (done: (blob: Blob | null) => void, type: string, quality: number) => void;
  toDataURL: (type: string, quality: number) => string;
};

describe('preparePhoto on the web', () => {
  /** How `toBlob` answers: with a picture, with none, never, or only when `late` is called. */
  let answer: 'picture' | 'none' | 'never' | 'late' = 'picture';
  let late: () => void = () => undefined;
  let dataUrl = '';
  let natural: { width: number; height: number } | null = null;
  let sizes: number[] = [];
  let encodes: unknown[][] = [];
  let drawn: unknown[][] = [];
  let canvases: CanvasStub[] = [];
  let made: string[] = [];
  let handed: Blob[] = [];
  let revoked: string[] = [];

  const JPEG_BYTES = 'fixture jpeg';

  function picture(size: number): Blob {
    const blob = new Blob([JPEG_BYTES], { type: 'image/jpeg' });
    Object.defineProperty(blob, 'size', { value: size });
    return blob;
  }

  function canvasStub(): CanvasStub {
    const canvas: CanvasStub = {
      width: 300,
      height: 150,
      getContext: () => ({
        drawImage: (...args: unknown[]) => {
          drawn.push([...args.slice(1), canvas.width, canvas.height]);
        },
      }),
      toBlob: (done, type, quality) => {
        encodes.push(['toBlob', type, quality]);
        const blob = picture(sizes.shift() ?? 400_000);
        if (answer === 'picture') done(blob);
        if (answer === 'none') done(null);
        if (answer === 'late') {
          late = () => {
            done(blob);
          };
        }
      },
      toDataURL: (type, quality) => {
        encodes.push(['toDataURL', type, quality]);
        return dataUrl;
      },
    };
    canvases.push(canvas);
    return canvas;
  }

  /** The browser's image element: it loads at `natural`, or fails when that is null. */
  class ImageStub {
    onload: () => void = () => undefined;
    onerror: () => void = () => undefined;
    naturalWidth = natural?.width ?? 0;
    naturalHeight = natural?.height ?? 0;
    set src(_uri: string) {
      queueMicrotask(() => {
        if (natural === null) this.onerror();
        else this.onload();
      });
    }
  }

  beforeEach(() => {
    answer = 'picture';
    dataUrl = `data:image/jpeg;base64,${btoa(JPEG_BYTES)}`;
    natural = { width: LANDSCAPE.width, height: LANDSCAPE.height };
    sizes = [];
    encodes = [];
    drawn = [];
    canvases = [];
    made = [];
    handed = [];
    revoked = [];
    vi.stubGlobal('document', { createElement: canvasStub });
    vi.stubGlobal('Image', ImageStub);
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (blob instanceof Blob) handed.push(blob);
      made.push(`blob:fixture/${String(made.length + 1)}`);
      return made[made.length - 1] ?? '';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((uri: string) => {
      revoked.push(uri);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function webUpload(): Promise<(typeof WebIndex)['upload']> {
    vi.resetModules();
    return (await vi.importActual<typeof WebIndex>('./index.web')).upload;
  }

  /** Every canvas has given its memory back. */
  function expectFreed(): void {
    expect(canvases.map(({ width, height }) => [width, height])).toEqual(
      canvases.map(() => [0, 0]),
    );
  }

  it('cropped and resized in one drawing, encoded as JPEG, measured from the blob', async () => {
    sizes = [9_000_000, 7_000_000];
    const upload = await webUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: CENTRED_SQUARE });
    expect(drawn).toEqual([[250, 0, 1500, 1500, 0, 0, 1080, 1080, 1080, 1080]]);
    expect(encodes).toEqual([
      ['toBlob', 'image/jpeg', 0.85],
      ['toBlob', 'image/jpeg', 0.7],
    ]);
    expect(outcome).toEqual({
      kind: 'ready',
      file: {
        kind: 'photo',
        contentType: 'image/jpeg',
        size: 7_000_000,
        width: 1080,
        height: 1080,
        durationMs: null,
        previewUri: 'blob:fixture/1',
      },
    });
    expectFreed();

    if (outcome.kind === 'ready') {
      upload.release([outcome.file]);
      upload.release([outcome.file]);
    }
    expect(revoked).toEqual(['blob:fixture/1']);
  });

  it('whole and never enlarged', async () => {
    natural = { width: 600, height: 451 };
    const upload = await webUpload();
    const outcome = await upload.preparePhoto(LANDSCAPE, { crop: null });
    expect(drawn).toEqual([[0, 0, 600, 451, 0, 0, 600, 451, 600, 451]]);
    expect(outcome).toMatchObject({ kind: 'ready', file: { width: 600, height: 451 } });
  });

  it('a toBlob that is late is answered for by an encode at once, and then ignored', async () => {
    vi.useFakeTimers();
    answer = 'late';
    const upload = await webUpload();
    const preparing = upload.preparePhoto(LANDSCAPE, { crop: null });
    await vi.advanceTimersByTimeAsync(399);
    expect(encodes).toEqual([['toBlob', 'image/jpeg', 0.85]]);
    await vi.advanceTimersByTimeAsync(1);
    expect(encodes).toEqual([
      ['toBlob', 'image/jpeg', 0.85],
      ['toDataURL', 'image/jpeg', 0.85],
    ]);
    const outcome = await preparing;
    expect(outcome).toMatchObject({
      kind: 'ready',
      file: { contentType: 'image/jpeg', size: JPEG_BYTES.length, previewUri: 'blob:fixture/1' },
    });
    await expect(handed[0]?.text()).resolves.toBe(JPEG_BYTES);

    late();
    await vi.advanceTimersByTimeAsync(1000);
    expect(made).toEqual(['blob:fixture/1']);
    expectFreed();
  });

  it('a toBlob that answers in time leaves no second encode behind', async () => {
    vi.useFakeTimers();
    const upload = await webUpload();
    await upload.preparePhoto(LANDSCAPE, { crop: null });
    await vi.advanceTimersByTimeAsync(1000);
    expect(encodes).toEqual([['toBlob', 'image/jpeg', 0.85]]);
  });

  it('too large on the web', async () => {
    sizes = [PHOTO_MAX_BYTES + 1, PHOTO_MAX_BYTES + 1];
    const upload = await webUpload();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual({
      kind: 'rejected',
      reason: 'photo_too_large',
    });
    expect(made).toEqual([]);
    expectFreed();
  });

  it('cannot decode on the web', async () => {
    natural = null;
    const upload = await webUpload();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual({
      kind: 'rejected',
      reason: 'unsupported_format',
    });
  });

  it('cannot encode on the web, at once or late', async () => {
    const failed = { kind: 'failed', code: 'upload.encode_failed' };
    const upload = await webUpload();
    answer = 'none';
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null })).resolves.toEqual(failed);

    vi.useFakeTimers();
    answer = 'never';
    // What a browser answers for a canvas it cannot encode, and for a type it does not know.
    for (const empty of ['data:,', `data:image/png;base64,${btoa('png')}`]) {
      dataUrl = empty;
      const preparing = upload.preparePhoto(LANDSCAPE, { crop: null });
      await vi.advanceTimersByTimeAsync(400);
      await expect(preparing).resolves.toEqual(failed);
    }
    expect(made).toEqual([]);
    expectFreed();
  });

  it('cancelled before it starts, while it is decoded and while it is encoded', async () => {
    vi.useFakeTimers();
    answer = 'late';
    const upload = await webUpload();
    const before = AbortSignal.abort();
    await expect(upload.preparePhoto(LANDSCAPE, { crop: null, signal: before })).resolves.toEqual({
      kind: 'cancelled',
    });
    expect(canvases).toEqual([]);

    const decoding = new AbortController();
    const first = upload.preparePhoto(LANDSCAPE, { crop: null, signal: decoding.signal });
    decoding.abort();
    await expect(first).resolves.toEqual({ kind: 'cancelled' });
    expect(encodes).toEqual([]);

    const encoding = new AbortController();
    const second = upload.preparePhoto(LANDSCAPE, { crop: null, signal: encoding.signal });
    await vi.advanceTimersByTimeAsync(100);
    expect(encodes).toHaveLength(1);
    encoding.abort();
    await expect(second).resolves.toEqual({ kind: 'cancelled' });
    late();
    await vi.advanceTimersByTimeAsync(1000);
    expect(encodes).toHaveLength(1);
    expect(made).toEqual([]);
    expectFreed();
  });

  it('a drawing of the app is encoded once and decoded never', async () => {
    const upload = await webUpload();
    const { offerCanvas, withdrawCanvas } = await vi.importActual<typeof WebPhoto>('./web-photo');
    natural = null; // an image element would fail
    const slide = canvasStub();
    slide.width = 1080;
    slide.height = 1350;
    const uri = offerCanvas(slide as unknown as HTMLCanvasElement);
    const item: PickedPhoto = { ...LANDSCAPE, previewUri: uri, width: 1080, height: 1350 };
    await expect(upload.preparePhoto(item, { crop: null })).resolves.toMatchObject({
      kind: 'ready',
      file: { width: 1080, height: 1350 },
    });
    expect(encodes).toEqual([['toBlob', 'image/jpeg', 0.85]]);
    // It stays its owner's until it is withdrawn.
    expect([slide.width, slide.height]).toEqual([1080, 1350]);
    withdrawCanvas(uri);
    withdrawCanvas(uri);
    expectFreed();
    await expect(upload.preparePhoto(item, { crop: null })).resolves.toMatchObject({
      kind: 'rejected',
    });
  });

  it('the web needs no image library', () => {
    expect(webSource).not.toContain('expo-image-manipulator');
  });
});

/** The smallest that can be read: one track of a picture, with a place beside it. */
function toldVideo(): Uint8Array<ArrayBuffer> {
  const box = (type: string, ...parts: number[][]): number[] => {
    const body = parts.flat();
    const length = body.length + 8;
    return [0, 0, Math.floor(length / 256), length % 256, ...lettersOf(type), ...body];
  };
  const none = (count: number): number[] => Array.from({ length: count }, () => 0);
  const table = box('stbl', box('stsd', none(8)));
  const media = box('mdia', box('hdlr', none(8), lettersOf('vide'), none(12)), box('minf', table));
  return new Uint8Array([
    ...box('ftyp', lettersOf('isom')),
    ...box('mdat', lettersOf('picture')),
    ...box('moov', box('trak', media), box('udta', lettersOf(PLACE))),
  ]);
}
const PLACE = '+40.7128-074.0060/';
const lettersOf = (text: string): number[] => Array.from(text, (letter) => letter.charCodeAt(0));
const wordsIn = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

describe('a video that no server will see', () => {
  it('on phones what the compressor wrote is emptied in its place', async () => {
    compressedAs(19_000_000);
    const bytes = toldVideo();
    lab.sizeOf.set(COMPRESSED, bytes.length);
    lab.bytesOf.set(COMPRESSED, bytes);
    const upload = await nativeUpload();
    expect(wordsIn(bytes)).toContain(PLACE);
    await expect(
      upload.prepareVideo(CLIP, { ...videoOptions(), plain: true }),
    ).resolves.toMatchObject({ kind: 'ready' });
    expect(wordsIn(bytes)).not.toContain(PLACE);
    expect(wordsIn(bytes)).toContain('picture');
    expect(lab.closed).toBe(1);
  });

  it('on phones one that cannot be read is deleted and refused', async () => {
    compressedAs(19_000_000);
    lab.sizeOf.set(COMPRESSED, 40);
    lab.bytesOf.set(COMPRESSED, new Uint8Array(40).fill(7));
    const upload = await nativeUpload();
    await expect(upload.prepareVideo(CLIP, { ...videoOptions(), plain: true })).resolves.toEqual({
      kind: 'rejected',
      reason: 'not_plain',
    });
    expect(lab.deleted).toEqual([COMPRESSED]);
    expect(lab.closed).toBe(1);
  });

  it('on phones the picker’s copy goes where it is asked for, and nothing else of the person', async () => {
    const upload = await nativeUpload();
    const copy = 'file:///cache/ImagePicker/1.mov';
    const own = 'file:///library/1.mov';
    upload.release([{ previewUri: copy }, { previewUri: own, withPicked: true }]);
    expect(lab.deleted).toEqual([]);
    upload.release([{ previewUri: copy, withPicked: true }]);
    expect(lab.deleted).toEqual([copy]);
  });

  it('on phones its still is drawn once more, and the first drawing goes', async () => {
    const upload = await nativeUpload();
    const still = await upload.stillOf({ previewUri: COMPRESSED });
    expect(still).toMatchObject({ kind: 'photo', contentType: 'image/jpeg' });
    expect(lab.deleted).toContain('file:///cache/fixture-frame.jpeg');
    expect(still?.previewUri).not.toBe('file:///cache/fixture-frame.jpeg');
    await expect(upload.stillOf({ previewUri: 'file:///cache/other.mp4' })).resolves.toBeNull();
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
      assets: [{ uri: previewUri, width: 1280, height: 720, type: 'video', duration: 20, file }],
    });
    await upload.pickVideo();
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

  it('web: one that no server will see is another file of the same length', async () => {
    const bytes = toldVideo();
    const file = new File([bytes], 'IMG_20261230.mov', { type: 'video/quicktime' });
    const upload = await webWith(file, WEB_CLIP.previewUri);
    const made: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      made.push(blob as Blob);
      return 'blob:fixture/plain';
    });
    const plain = { ...videoOptions(), plain: true };
    await expect(upload.prepareVideo(WEB_CLIP, plain)).resolves.toMatchObject({
      kind: 'ready',
      file: { previewUri: 'blob:fixture/plain', size: bytes.length, contentType: file.type },
    });
    const [blob] = made;
    if (blob === undefined) throw new Error('no file was made');
    expect(blob).not.toBeInstanceOf(File);
    const after = new Uint8Array(await blob.arrayBuffer());
    expect(after).toHaveLength(bytes.length);
    expect(wordsIn(after)).not.toContain(PLACE);
    expect(wordsIn(after)).toContain('picture');

    const other = await webWith(new File(['nothing'], 'x', { type: 'video/mp4' }), 'blob:x');
    await expect(other.prepareVideo({ ...WEB_CLIP, previewUri: 'blob:x' }, plain)).resolves.toEqual(
      { kind: 'rejected', reason: 'not_plain' },
    );
  });

  it('web: one for a private chat can be tried again where its code did not load', async () => {
    const file = sizedFile(1_000, 'video/mp4');
    const upload = await webWith(file, WEB_CLIP.previewUri);
    vi.doMock('./private-video', () => {
      throw new Error('fixture: no connection');
    });
    try {
      const plain = { ...videoOptions(), plain: true };
      await expect(upload.prepareVideo(WEB_CLIP, plain)).resolves.toEqual({
        kind: 'failed',
        code: 'upload.network',
      });
      await expect(upload.stillOf(WEB_CLIP)).resolves.toBeNull();
      // One that the service reads needs none of it.
      await expect(upload.prepareVideo(WEB_CLIP, videoOptions())).resolves.toMatchObject({
        kind: 'ready',
      });
    } finally {
      vi.doUnmock('./private-video');
    }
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
