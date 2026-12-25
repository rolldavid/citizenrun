import { newId } from '@citizenrun/shared';
import type { PostView, UploadTicket } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { RenderHookResult } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNudge } from '@/features/nudges';
import type { NudgeViewModel } from '@/features/nudges';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { getI18n } from '@/lib/i18n';
import { setViewerPresence } from '@/lib/viewer';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import type { PreparedFile } from '@/platform/upload';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { uploadFake } from '@/test/platform/upload';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import type { PostUploadViewModel } from '../view-models/create.types';

import { postUpload, usePostUpload } from './post-upload';
import type { PostUploadJob } from './post-upload';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The nudges feature's index also exports its slots. react-native-safe-area-context and
// react-native-svg name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web.
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const NOW = '2027-03-01T12:00:00.000Z';
const TICKET_EXPIRES = '2027-03-01T12:05:00.000Z';

function ticket(index: number): UploadTicket {
  return {
    uploadId: `01890000-0000-7000-8000-${String(900 + index).padStart(12, '0')}`,
    key: `incoming/fixture-${String(index)}`,
    method: 'POST',
    url: 'https://bucket.example.test/upload',
    fields: {},
    headers: {},
    maxBytes: 20_000_000,
    expiresAt: TICKET_EXPIRES,
  };
}

const PHOTO: PreparedFile = {
  kind: 'photo',
  contentType: 'image/jpeg',
  size: 100,
  width: 1080,
  height: 1350,
  durationMs: null,
  previewUri: 'blob:fixture-100',
};

function photoJob(): PostUploadJob {
  return {
    postId: newId(),
    caption: 'A fixture caption',
    tags: [],
    media: { kind: 'photos', files: [PHOTO] },
    picked: [],
    making: {
      media: [],
      ratio: 'portrait',
      slideId: null,
      tags: [],
      caption: '',
      picked: new Map(),
      serial: 0,
    },
  };
}

function postOf(id: string): PostView {
  return fixturePost({ id, status: 'processing', caption: 'A fixture caption' });
}

let stub: ApiStub;
type Hooks = { upload: PostUploadViewModel; nudge: NudgeViewModel };
let hooks: RenderHookResult<Hooks, unknown> | null = null;

/** Renders the hooks under test in one tree, inside the app's i18n and a query client. */
function renderHooks<R>(hook: () => R): RenderHookResult<R, unknown> {
  function Wrapper({ children }: { children: ReactNode }): JSX.Element {
    return (
      <I18nextProvider i18n={getI18n()}>
        <QueryClientProvider client={queryClient.get()}>{children}</QueryClientProvider>
      </I18nextProvider>
    );
  }
  return renderHook(hook, { wrapper: Wrapper });
}

function current(): Hooks {
  if (hooks === null) throw new Error('not mounted');
  return hooks.result.current;
}

/** E-UPL-01 gives a ticket; E-POST-01 answers by `posts`, called with the attempt's index. */
function routes(posts: (body: { id: string }, index: number) => StubReply): void {
  stub.use([
    { method: 'POST', path: '/v1/uploads', reply: (_request, index) => json(201, ticket(index)) },
    {
      method: 'POST',
      path: '/v1/posts',
      reply: (request, index) => posts(request.body as { id: string }, index),
    },
    { method: 'POST', path: '/v1/me/events', reply: { kind: 'empty', status: 204 } },
  ]);
}

/** Home, where the upload row stands. */
function mount(): RenderHookResult<Hooks, unknown> {
  setRoute('/');
  hooks = renderHooks(() => ({
    upload: usePostUpload().state,
    nudge: useNudge('after_post', true),
  }));
  return hooks;
}

function posts(): number {
  return stub.requests.filter((request) => request.path === '/v1/posts').length;
}

async function untilFailed(): Promise<Extract<PostUploadViewModel, { status: 'failed' }>> {
  await waitFor(() => {
    expect(current().upload?.status).toBe('failed');
  });
  const state = current().upload;
  if (state?.status !== 'failed') throw new Error('expected a failed upload');
  return state;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetNudgeVisitForTests();
  linksFake.appPromotionSupported = true;
  setViewerPresence('signedIn');
  // The bar was closed now, so rule 4 holds nothing back.
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
  stub = installApiStub([]);
  configureTestApiClient();
  postUpload.resetForTests();
  setSessionPresence('present');
  hooks = null;
});

afterEach(() => {
  postUpload.resetForTests();
  resetSessionPresence();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetRouterMock();
  setViewerPresence('unknown');
});

describe('the post upload', () => {
  it('a published post asks for the post nudge', async () => {
    routes((body) => json(201, postOf(body.id)));
    mount();
    act(() => {
      postUpload.start(photoJob(), queryClient.get());
    });
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_post');
    });
    expect(current().upload).toBeNull();
    expect(posts()).toBe(1);
  });

  it('the idempotent repeat also asks once', async () => {
    // The first answer is lost; the retry repeats the same id and the API answers 200.
    routes((body, index) => (index === 0 ? apiError(500, 'internal') : json(200, postOf(body.id))));
    const first = mount();
    act(() => {
      postUpload.start(photoJob(), queryClient.get());
    });
    const failed = await untilFailed();
    expect(current().nudge).toBeNull();

    act(() => {
      failed.onRetry?.();
    });
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_post');
    });
    expect(current().upload).toBeNull();
    expect(posts()).toBe(2);

    first.rerender();
    expect(current().nudge?.id).toBe('after_post');
    // The registry shows it once: a new slot on Home finds nothing.
    first.unmount();
    mount();
    expect(current().nudge).toBeNull();
  });

  it('a refused post asks for nothing', async () => {
    routes(() => apiError(422, 'links_not_allowed'));
    mount();
    act(() => {
      postUpload.start(photoJob(), queryClient.get());
    });
    const failed = await untilFailed();
    expect(failed.failure).toBe('links_not_allowed');
    expect(current().nudge).toBeNull();
  });

  it('a failed upload asks for nothing', async () => {
    routes((body) => json(201, postOf(body.id)));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    }
    mount();
    act(() => {
      postUpload.start(photoJob(), queryClient.get());
    });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await waitFor(() => {
        expect(uploadFake.calls.filter((call) => call.op === 'send').length).toBe(attempt);
      });
      const failed = await untilFailed();
      expect(failed.failure).toBe('upload_failed');
      if (attempt < 3) {
        act(() => {
          failed.onRetry?.();
        });
      }
    }
    expect(posts()).toBe(0);
    expect(current().nudge).toBeNull();
  });
});
