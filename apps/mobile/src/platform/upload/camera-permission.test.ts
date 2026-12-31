import {
  PermissionStatus,
  getCameraPermissionsAsync,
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
});

describe('the camera permission on phones', () => {
  it('asks nothing when it is only read', async () => {
    getPermission.mockResolvedValue(permissionOf({ status: 'undetermined', canAskAgain: true }));
    await expect((await load('native')).getCameraPermission()).resolves.toBe('undetermined');
    getPermission.mockResolvedValue(permissionOf({ status: 'denied', canAskAgain: false }));
    await expect((await load('native')).getCameraPermission()).resolves.toBe('blocked');
    expect(requestPermission).not.toHaveBeenCalled();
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
  });
});

it('the web has no camera to ask for', async () => {
  const upload = await load('web');
  await expect(upload.getCameraPermission()).resolves.toBe('unsupported');
  await expect(upload.requestCameraPermission()).resolves.toBe('unsupported');
  expect(getPermission).not.toHaveBeenCalled();
});
