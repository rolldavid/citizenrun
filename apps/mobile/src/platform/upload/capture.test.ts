import {
  PermissionStatus,
  getCameraPermissionsAsync,
  launchCameraAsync,
  requestCameraPermissionsAsync,
} from 'expo-image-picker';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { UploadModule } from './types';

vi.mock('expo-image-picker', () => ({
  PermissionStatus: { GRANTED: 'granted', UNDETERMINED: 'undetermined', DENIED: 'denied' },
  launchImageLibraryAsync: vi.fn(),
  getMediaLibraryPermissionsAsync: vi.fn(),
  getCameraPermissionsAsync: vi.fn(),
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: vi.fn(),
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

const getPermission = vi.mocked(getCameraPermissionsAsync);
const requestPermission = vi.mocked(requestCameraPermissionsAsync);
const camera = vi.mocked(launchCameraAsync);

type Answer = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };

function permissionOf({
  status,
  canAskAgain,
}: Answer): Awaited<ReturnType<typeof getCameraPermissionsAsync>> {
  return {
    status: {
      granted: PermissionStatus.GRANTED,
      denied: PermissionStatus.DENIED,
      undetermined: PermissionStatus.UNDETERMINED,
    }[status],
    canAskAgain,
    granted: status === 'granted',
    expires: 'never',
  };
}

async function load(file: 'native' | 'web'): Promise<UploadModule> {
  vi.resetModules();
  return file === 'native'
    ? (await vi.importActual<typeof NativeIndex>('./index.native')).upload
    : (await vi.importActual<typeof WebIndex>('./index.web')).upload;
}

beforeEach(() => {
  getPermission.mockReset();
  requestPermission.mockReset();
  camera.mockReset();
});

describe('capture on phones', () => {
  it('capture asks nothing without a grant', async () => {
    getPermission.mockResolvedValue(permissionOf({ status: 'undetermined', canAskAgain: true }));
    const upload = await load('native');
    await expect(upload.capture('photo')).resolves.toEqual({
      kind: 'denied',
      state: 'undetermined',
    });
    expect(requestPermission).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
  });

  it('blocked camera', async () => {
    getPermission.mockResolvedValue(permissionOf({ status: 'denied', canAskAgain: false }));
    await expect((await load('native')).capture('video')).resolves.toEqual({
      kind: 'denied',
      state: 'blocked',
    });
    expect(camera).not.toHaveBeenCalled();
  });

  it('capture a video', async () => {
    getPermission.mockResolvedValue(permissionOf({ status: 'granted', canAskAgain: true }));
    camera.mockResolvedValue({
      canceled: false,
      assets: [
        {
          uri: 'file:///camera/fixture-clip.mov',
          width: 1920,
          height: 1080,
          type: 'video',
          duration: 8_000,
          mimeType: 'video/quicktime',
          fileSize: 12_000_000,
        },
      ],
    });
    const upload = await load('native');
    const outcome = await upload.capture('video');
    expect(camera.mock.calls).toStrictEqual([
      [{ mediaTypes: ['videos'], quality: 1, exif: false, videoMaxDuration: 60 }],
    ]);
    expect(outcome).toEqual({
      kind: 'picked',
      items: [
        {
          kind: 'video',
          previewUri: 'file:///camera/fixture-clip.mov',
          width: 1920,
          height: 1080,
          durationMs: 8_000,
          mimeType: 'video/quicktime',
          fileSize: 12_000_000,
        },
      ],
      truncated: false,
    });
  });

  it('a photo, a cancel and a failure', async () => {
    getPermission.mockResolvedValue(permissionOf({ status: 'granted', canAskAgain: true }));
    camera.mockResolvedValueOnce({ canceled: true, assets: null });
    const upload = await load('native');
    await expect(upload.capture('photo')).resolves.toEqual({ kind: 'cancelled' });
    expect(camera.mock.calls[0]?.[0]).toMatchObject({ mediaTypes: ['images'] });
    camera.mockRejectedValueOnce(new Error('fixture camera failure'));
    await expect(upload.capture('photo')).resolves.toEqual({
      kind: 'failed',
      code: 'upload.picker_failed',
    });
  });

  it('request maps the answer', async () => {
    requestPermission.mockResolvedValue(permissionOf({ status: 'granted', canAskAgain: true }));
    const upload = await load('native');
    await expect(upload.requestCameraPermission()).resolves.toBe('granted');
    requestPermission.mockResolvedValue(permissionOf({ status: 'denied', canAskAgain: true }));
    await expect(upload.requestCameraPermission()).resolves.toBe('denied');
  });

  it('a library error answers unsupported and never throws', async () => {
    getPermission.mockRejectedValue(new Error('fixture'));
    requestPermission.mockRejectedValue(new Error('fixture'));
    const upload = await load('native');
    await expect(upload.getCameraPermission()).resolves.toBe('unsupported');
    await expect(upload.requestCameraPermission()).resolves.toBe('unsupported');
    await expect(upload.capture('photo')).resolves.toEqual({
      kind: 'denied',
      state: 'unsupported',
    });
  });

  it('phones capture and compress, and have no drop', async () => {
    const upload = await load('native');
    expect(upload.captureSupported).toBe(true);
    expect(upload.videoCompressionSupported).toBe(true);
    expect(upload.dropSupported).toBe(false);
  });
});

describe('capture on the web', () => {
  it('the web has no camera', async () => {
    const upload = await load('web');
    await expect(upload.capture('video')).resolves.toEqual({ kind: 'unsupported' });
    await expect(upload.getCameraPermission()).resolves.toBe('unsupported');
    await expect(upload.requestCameraPermission()).resolves.toBe('unsupported');
    expect(upload.captureSupported).toBe(false);
    expect(upload.videoCompressionSupported).toBe(false);
    expect(upload.dropSupported).toBe(true);
    expect(getPermission).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
  });
});
