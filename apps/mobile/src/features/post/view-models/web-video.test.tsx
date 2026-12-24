import { act } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { postUpload } from '../data/post-upload';

import { useCreateViewModel } from './use-create-view-model';

// A video posted from a browser, with the real web upload module: the picker's answer, the ticket,
// the bytes sent to storage and the post that names them.

const picker = vi.hoisted(() => ({ launchImageLibraryAsync: vi.fn() }));

vi.mock('@/platform/upload', () => import('@/platform/upload/index.web'));
vi.mock('expo-image-picker', () => picker);
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: { manipulate: vi.fn() },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const KEY = 'incoming/fixture-clip.mp4';
const STORAGE = 'https://media.example.test/';

/** Storage that takes every file at once. */
class StorageXhr {
  static sent: { url: string; file: unknown }[] = [];
  readonly upload = { onprogress: null };
  onload: (() => void) | null = null;
  status = 0;
  private url = '';
  open(_method: string, url: string): void {
    this.url = url;
  }
  setRequestHeader(): void {
    // the ticket's fields travel in the form
  }
  send(body: FormData): void {
    StorageXhr.sent.push({ url: this.url, file: body.get('file') });
    this.status = 204;
    this.onload?.();
  }
  abort(): void {
    // nothing is ever under way
  }
}

let stub: ApiStub;

beforeEach(() => {
  StorageXhr.sent = [];
  vi.stubGlobal('XMLHttpRequest', StorageXhr);
  stub = installApiStub([
    {
      method: 'POST',
      path: '/v1/uploads',
      reply: () =>
        json(201, {
          uploadId: '0b7e4bd8-62a4-4c8e-9a52-5d2f0c1e7a10',
          key: KEY,
          method: 'POST',
          url: STORAGE,
          fields: { key: KEY, policy: 'fixture-policy' },
          headers: {},
          maxBytes: 262_144_000,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        }),
    },
    {
      method: 'POST',
      path: '/v1/posts',
      reply: (request) => {
        const { id } = request.body as { id: string }; // the stub hands the parsed JSON body
        return json(201, fixturePost({ id, status: 'processing' }));
      },
    },
  ]);
  configureTestApiClient();
  markNavigationReady();
  postUpload.resetForTests();
});

afterEach(() => {
  postUpload.resetForTests();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

async function pickClip(duration: number, type = 'video/mp4') {
  const file = new File(['fixture clip'], 'clip.mp4', { type });
  picker.launchImageLibraryAsync.mockResolvedValueOnce({
    canceled: false,
    // As expo-image-picker answers in a browser: the length in seconds.
    assets: [{ uri: 'blob:fixture/clip', width: 720, height: 1280, type: 'video', duration, file }],
  });
  writeMeToCache(queryClient.get(), fixtureMe({}));
  const hook = renderHookWithClient(() => useCreateViewModel({ presentation: 'screen' }));
  act(() => {
    hook.result.current.onChoose();
  });
  await vi.waitFor(() => {
    const { stage, failure } = hook.result.current;
    expect(stage === 'details' || failure !== null).toBe(true);
  });
  return { hook, file };
}

it('a video picked in a browser is uploaded and posted', async () => {
  const { hook, file } = await pickClip(42.5);
  expect(hook.result.current).toMatchObject({
    stage: 'details',
    failure: null,
    media: [{ kind: 'video', durationMs: 42_500 }],
  });
  act(() => {
    hook.result.current.onPost('Fixture caption');
  });
  await vi.waitFor(() => {
    expect(postUpload.postedSeq()).toBe(1);
  });
  const bodies = (path: string) =>
    stub.requests.filter((request) => request.path === path).map((request) => request.body);
  expect(bodies('/v1/uploads')).toEqual([
    { kind: 'video', purpose: 'post', contentType: 'video/mp4', size: file.size },
  ]);
  expect(StorageXhr.sent).toHaveLength(1);
  expect(StorageXhr.sent[0]).toMatchObject({ url: STORAGE });
  expect(StorageXhr.sent[0]?.file).toBeInstanceOf(Blob);
  expect(bodies('/v1/posts')).toMatchObject([
    { caption: 'Fixture caption', media: [{ uploadKey: KEY }] },
  ]);
});

it('a video over a minute is refused when it is picked, not after it is uploaded', async () => {
  const { hook } = await pickClip(75);
  expect(hook.result.current).toMatchObject({ stage: 'pick', failure: 'video_too_long' });
  expect(stub.requests.filter((request) => request.path === '/v1/uploads')).toEqual([]);
});
