import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebMedia from './web-media';
import type { PickOutcome } from './types';
import { useWindowFileDrop } from './use-file-drop';
import { readVideoMetadata } from './web-media';

vi.mock('./web-media', async (importOriginal) => ({
  ...(await importOriginal<typeof WebMedia>()),
  readVideoMetadata: vi.fn(),
}));
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: vi.fn(),
  getMediaLibraryPermissionsAsync: vi.fn(),
}));
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: { manipulate: vi.fn() },
}));
vi.mock('expo-file-system', () => ({ File: vi.fn() }));
vi.mock('react-native-compressor', () => ({
  Video: { compress: vi.fn(), cancelCompression: vi.fn() },
  getVideoMetaData: vi.fn(),
}));

/** What createImageBitmap answers for each file name; a missing name cannot be decoded. */
const sizes = new Map<string, { width: number; height: number }>();
let made: string[] = [];
let revoked: string[] = [];

function image(name: string, width = 1200, height = 1500): File {
  sizes.set(name, { width, height });
  return new File(['fixture'], name, { type: 'image/jpeg' });
}

function dragEvent(
  type: 'dragenter' | 'dragover' | 'dragleave' | 'drop',
  transfer: { types?: string[]; files?: File[] } | null,
  relatedTarget: EventTarget | null = null,
): Event {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: transfer === null ? null : { types: transfer.types ?? [], files: transfer.files ?? [] },
  });
  Object.defineProperty(event, 'relatedTarget', { value: relatedTarget });
  return event;
}

function fire(event: Event): Event {
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  sizes.clear();
  made = [];
  revoked = [];
  vi.mocked(readVideoMetadata).mockReset();
  let count = 0;
  Object.assign(URL, {
    createObjectURL: (file: File): string => {
      count += 1;
      const uri = `blob:fixture/${String(count)}-${file.name}`;
      made.push(uri);
      return uri;
    },
    revokeObjectURL: (uri: string): void => {
      revoked.push(uri);
    },
  });
  vi.stubGlobal('createImageBitmap', (file: File) => {
    const size = sizes.get(file.name);
    return size === undefined
      ? Promise.reject(new Error('fixture decode failure'))
      : Promise.resolve({ ...size, close: () => undefined });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useWindowFileDrop', () => {
  it('a document goes to the page that takes documents, by its name, and a photo as before', async () => {
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    const onFile = vi.fn();
    const remember = vi.fn();
    const withFiles: { onFile?: typeof onFile } = { onFile };
    const { rerender } = renderHook(
      (opts: typeof withFiles) => useWindowFileDrop({ enabled: true, onDrop, ...opts }, remember),
      { initialProps: withFiles },
    );
    const agenda = new File(['fixture'], 'Agenda.pdf', { type: 'application/pdf' });
    fire(dragEvent('drop', { types: ['Files'], files: [agenda] }));
    expect(onFile).toHaveBeenCalledWith({
      kind: 'file',
      previewUri: made[0],
      name: 'Agenda.pdf',
      mimeType: 'application/pdf',
      fileSize: 7,
    });
    expect(remember).toHaveBeenCalledWith(made[0], agenda);
    fire(dragEvent('drop', { types: ['Files'], files: [image('a.jpg')] }));
    await waitFor(() => {
      expect(onDrop).toHaveBeenCalledTimes(1);
    });
    expect(onDrop.mock.calls[0]?.[0].kind).toBe('picked');
    expect(onFile).toHaveBeenCalledTimes(1);
    // Where no page takes documents, one is what it was: nothing that can be used.
    rerender({});
    fire(dragEvent('drop', { types: ['Files'], files: [agenda] }));
    await waitFor(() => {
      expect(onDrop).toHaveBeenCalledTimes(2);
    });
    expect(onDrop.mock.calls[1]?.[0].kind).not.toBe('picked');
  });

  describe('pasting', () => {
    function pasteEvent(files: File[], text = ''): Event {
      const event = new Event('paste', { cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { files, getData: () => text } });
      return event;
    }

    it('a pasted photo comes as a dropped one does, where that is asked for', async () => {
      const onDrop = vi.fn<(outcome: PickOutcome) => void>();
      const { rerender } = renderHook(
        (opts: { pastes: boolean }) =>
          useWindowFileDrop({ enabled: true, onDrop, ...opts }, () => undefined),
        { initialProps: { pastes: false } },
      );
      expect(fire(pasteEvent([image('a.png')])).defaultPrevented).toBe(false);
      rerender({ pastes: true });
      expect(fire(pasteEvent([image('b.png', 30, 40)])).defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(onDrop).toHaveBeenCalledTimes(1);
      });
      expect(onDrop.mock.calls[0]?.[0]).toMatchObject({
        kind: 'picked',
        items: [{ kind: 'photo', width: 30, height: 40 }],
      });
    });

    it('words stay words, also when a picture of them comes along', () => {
      const onDrop = vi.fn<(outcome: PickOutcome) => void>();
      renderHook(() => useWindowFileDrop({ enabled: true, onDrop, pastes: true }, () => undefined));
      expect(fire(pasteEvent([], 'Hello')).defaultPrevented).toBe(false);
      expect(fire(pasteEvent([image('words.png')], 'Hello')).defaultPrevented).toBe(false);
      expect(made).toEqual([]);
    });
  });

  it('where nothing is taken, a dropped file does not carry the page away', () => {
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    const { result, rerender, unmount } = renderHook(
      (opts: { guards: boolean }) =>
        useWindowFileDrop({ enabled: false, onDrop, pastes: true, ...opts }, () => undefined),
      { initialProps: { guards: false } },
    );
    const files = [image('a.jpg')];
    expect(fire(dragEvent('drop', { types: ['Files'], files })).defaultPrevented).toBe(false);
    rerender({ guards: true });
    expect(fire(dragEvent('dragover', { types: ['Files'] })).defaultPrevented).toBe(true);
    expect(fire(dragEvent('drop', { types: ['Files'], files })).defaultPrevented).toBe(true);
    expect(result.current.dragging).toBe(false);
    // Words dragged from one place to another are the browser's own.
    expect(fire(dragEvent('drop', { types: ['text/plain'] })).defaultPrevented).toBe(false);
    expect(made).toEqual([]);
    unmount();
    expect(fire(dragEvent('drop', { types: ['Files'], files })).defaultPrevented).toBe(false);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('dragging follows files over the window', () => {
    const { result } = renderHook(() =>
      useWindowFileDrop({ enabled: true, onDrop: () => undefined }, () => undefined),
    );
    expect(result.current.dragging).toBe(false);
    fire(dragEvent('dragenter', { types: ['Files'] }));
    expect(result.current.dragging).toBe(true);
    // Moving from one element to another inside the page keeps it.
    fire(dragEvent('dragleave', { types: ['Files'] }, document.body));
    expect(result.current.dragging).toBe(true);
    fire(dragEvent('dragleave', { types: ['Files'] }, null));
    expect(result.current.dragging).toBe(false);
    fire(dragEvent('dragenter', { types: ['text/plain'] }));
    expect(result.current.dragging).toBe(false);
  });

  it('a drop of photos', async () => {
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    const remember = vi.fn<(uri: string, file: File) => void>();
    const { result } = renderHook(() => useWindowFileDrop({ enabled: true, onDrop }, remember));
    const files = [image('a.jpg', 100, 200), image('b.jpg', 300, 400), image('c.jpg', 500, 600)];
    const over = fire(dragEvent('dragover', { types: ['Files'] }));
    expect(over.defaultPrevented).toBe(true);
    expect(result.current.dragging).toBe(true);
    const drop = fire(dragEvent('drop', { types: ['Files'], files }));
    expect(drop.defaultPrevented).toBe(true);
    expect(result.current.dragging).toBe(false);
    await waitFor(() => {
      expect(onDrop).toHaveBeenCalledTimes(1);
    });
    expect(onDrop).toHaveBeenCalledWith({
      kind: 'picked',
      items: [
        {
          kind: 'photo',
          previewUri: made[0],
          width: 100,
          height: 200,
          mimeType: 'image/jpeg',
          fileSize: 7,
        },
        {
          kind: 'photo',
          previewUri: made[1],
          width: 300,
          height: 400,
          mimeType: 'image/jpeg',
          fileSize: 7,
        },
        {
          kind: 'photo',
          previewUri: made[2],
          width: 500,
          height: 600,
          mimeType: 'image/jpeg',
          fileSize: 7,
        },
      ],
      truncated: false,
    });
    expect(remember.mock.calls).toEqual(files.map((file, index) => [made[index], file]));
    expect(revoked).toEqual([]);
  });

  it('a mixed drop', async () => {
    vi.mocked(readVideoMetadata).mockResolvedValue({ width: 1280, height: 720, durationMs: 9000 });
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    renderHook(() => useWindowFileDrop({ enabled: true, onDrop }, () => undefined));
    const clip = new File(['fixture'], 'clip.mp4', { type: 'video/mp4' });
    fire(dragEvent('drop', { types: ['Files'], files: [image('a.jpg'), clip] }));
    await waitFor(() => {
      expect(onDrop).toHaveBeenCalledWith({ kind: 'invalid_selection', reason: 'mixed' });
    });
    expect(readVideoMetadata).toHaveBeenCalledWith(clip, 5000);
  });

  it('a dropped video is measured from its metadata', async () => {
    vi.mocked(readVideoMetadata).mockResolvedValue(null);
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    renderHook(() => useWindowFileDrop({ enabled: true, onDrop }, () => undefined));
    const clip = new File(['fixture'], 'clip.webm', { type: 'video/webm' });
    fire(dragEvent('drop', { types: ['Files'], files: [clip] }));
    await waitFor(() => {
      expect(onDrop).toHaveBeenCalledWith({
        kind: 'picked',
        items: [
          {
            kind: 'video',
            previewUri: made[0],
            width: 0,
            height: 0,
            durationMs: null,
            mimeType: 'video/webm',
            fileSize: 7,
          },
        ],
        truncated: false,
      });
    });
  });

  it('an unreadable photo', async () => {
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    renderHook(() => useWindowFileDrop({ enabled: true, onDrop }, () => undefined));
    const unreadable = new File(['fixture'], 'broken.heic', { type: 'image/heic' });
    fire(dragEvent('drop', { types: ['Files'], files: [image('a.jpg'), unreadable] }));
    await waitFor(() => {
      expect(onDrop).toHaveBeenCalledTimes(1);
    });
    expect(onDrop).toHaveBeenCalledWith({ kind: 'failed', code: 'upload.decode_failed' });
    expect(made).toHaveLength(2);
    expect([...revoked].sort()).toEqual([...made].sort());
  });

  it('a drag of text drops nothing', async () => {
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    renderHook(() => useWindowFileDrop({ enabled: true, onDrop }, () => undefined));
    const drop = fire(dragEvent('drop', { types: ['text/plain'] }));
    expect(drop.defaultPrevented).toBe(true);
    await Promise.resolve();
    expect(onDrop).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  });

  it('disabled listens to nothing', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const onDrop = vi.fn<(outcome: PickOutcome) => void>();
    const { rerender, result } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useWindowFileDrop({ enabled, onDrop }, () => undefined),
      { initialProps: { enabled: false } },
    );
    const ignored = fire(dragEvent('drop', { types: ['Files'], files: [image('a.jpg')] }));
    expect(ignored.defaultPrevented).toBe(false);
    await Promise.resolve();
    expect(onDrop).not.toHaveBeenCalled();
    const types = ['dragenter', 'dragover', 'dragleave', 'drop'];
    expect(added.mock.calls.map(([type]) => type).filter((type) => types.includes(type))).toEqual(
      [],
    );

    rerender({ enabled: true });
    expect(added.mock.calls.map(([type]) => type).filter((type) => types.includes(type))).toEqual(
      types,
    );
    fire(dragEvent('dragenter', { types: ['Files'] }));
    expect(result.current.dragging).toBe(true);
    rerender({ enabled: false });
    expect(
      removed.mock.calls
        .map(([type]) => type)
        .filter((type) => types.includes(type))
        .sort(),
    ).toEqual([...types].sort());
    expect(result.current.dragging).toBe(false);
  });

  it('a new callback does not subscribe again', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const { rerender } = renderHook(
      ({ onDrop }: { onDrop: (outcome: PickOutcome) => void }) =>
        useWindowFileDrop({ enabled: true, onDrop }, () => undefined),
      { initialProps: { onDrop: () => undefined } },
    );
    const before = added.mock.calls.length;
    rerender({ onDrop: () => undefined });
    expect(added.mock.calls.length).toBe(before);
  });
});

describe('readVideoMetadata', () => {
  async function actual(): Promise<typeof WebMedia> {
    return vi.importActual<typeof WebMedia>('./web-media');
  }

  /** The detached element the next read makes: the one whose source is set. */
  function nextVideo(): { element: () => HTMLVideoElement } {
    const setSource = vi.spyOn(HTMLMediaElement.prototype, 'src', 'set');
    return {
      element: () => {
        const made: unknown = setSource.mock.contexts.at(-1);
        if (!(made instanceof HTMLVideoElement)) throw new Error('no video element was made');
        return made;
      },
    };
  }

  it('reads the size and length once, and frees the URL', async () => {
    const { readVideoMetadata: read } = await actual();
    const probe = nextVideo();
    const pending = read(new File(['fixture'], 'clip.mp4', { type: 'video/mp4' }), 5000);
    const element = probe.element();
    expect(element.preload).toBe('metadata');
    expect(element.muted).toBe(true);
    expect(element.isConnected).toBe(false);
    Object.defineProperties(element, {
      videoWidth: { value: 1280 },
      videoHeight: { value: 720 },
      duration: { value: 9.4004 },
    });
    element.dispatchEvent(new Event('loadedmetadata'));
    element.dispatchEvent(new Event('error'));
    await expect(pending).resolves.toEqual({ width: 1280, height: 720, durationMs: 9400 });
    expect(revoked).toEqual(made);
    expect(element.getAttribute('src')).toBeNull();
  });

  it('an error or a timeout answers null', async () => {
    const { readVideoMetadata: read } = await actual();
    const probe = nextVideo();
    const failed = read(new File(['fixture'], 'clip.mp4', { type: 'video/mp4' }), 5000);
    probe.element().dispatchEvent(new Event('error'));
    await expect(failed).resolves.toBeNull();

    vi.useFakeTimers();
    const slow = read(new File(['fixture'], 'slow.mp4', { type: 'video/mp4' }), 5000);
    vi.advanceTimersByTime(5000);
    await expect(slow).resolves.toBeNull();
    vi.useRealTimers();
    expect(revoked).toEqual(made);
  });

  it('an endless stream has no length', async () => {
    const { readVideoMetadata: read } = await actual();
    const probe = nextVideo();
    const pending = read(new File(['fixture'], 'live.mp4', { type: 'video/mp4' }), 5000);
    const element = probe.element();
    Object.defineProperties(element, {
      videoWidth: { value: 640 },
      videoHeight: { value: 360 },
      duration: { value: Number.POSITIVE_INFINITY },
    });
    element.dispatchEvent(new Event('loadedmetadata'));
    await expect(pending).resolves.toEqual({ width: 640, height: 360, durationMs: null });
  });
});

describe('phones', () => {
  it('phones never drag', async () => {
    const { upload } = await vi.importActual<typeof NativeIndex>('./index.native');
    const { result } = renderHook(() =>
      upload.useFileDrop({ enabled: true, onDrop: () => undefined }),
    );
    expect(result.current).toEqual({ dragging: false });
  });
});
