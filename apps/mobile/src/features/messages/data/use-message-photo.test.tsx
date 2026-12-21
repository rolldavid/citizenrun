import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { upload } from '@/platform/upload';
import type { PickedMedia, PickedPhoto, PickedVideo, SendOutcome } from '@/platform/upload';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { uploadFake } from '@/test/platform/upload';
import { renderHookWithClient } from '@/test/render-hook';

import { releaseLocalPhoto, useMessagePhoto } from './use-message-photo';
import type { PhotoToast } from './use-message-photo';

const UPLOADS = '/v1/uploads';

function photo(n: number, fileSize = 2_000 + n): PickedPhoto {
  return {
    kind: 'photo',
    previewUri: `blob:fixture-${String(n)}`,
    width: 1600,
    height: 1200,
    mimeType: 'image/jpeg',
    fileSize,
  };
}

const VIDEO: PickedVideo = {
  kind: 'video',
  previewUri: 'blob:fixture-video',
  width: 720,
  height: 1280,
  durationMs: 4_000,
  mimeType: 'video/mp4',
  fileSize: 900_000,
};

function ticket(n: number) {
  return {
    uploadId: `01890000-0000-7000-8000-00000000520${String(n)}`,
    key: `incoming/fixture/photo-${String(n)}.jpg`,
    method: 'POST',
    url: 'http://store.test/upload',
    fields: {},
    headers: {},
    maxBytes: 10_000_000,
    expiresAt: '2026-11-16T12:10:00.000Z',
  };
}

let stub: ApiStub;
let toasts: PhotoToast[];

function answer(reply: (callIndex: number) => StubReply): void {
  stub.use([{ method: 'POST', path: UPLOADS, reply: (_request, callIndex) => reply(callIndex) }]);
}

function ticketRequests(): unknown[] {
  return stub.requests.filter((request) => request.path === UPLOADS).map((request) => request.body);
}

function opsOf(op: string): number {
  return uploadFake.calls.filter((call) => 'op' in call && call.op === op).length;
}

async function flush(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
  }
}

function render() {
  return renderHookWithClient(() =>
    useMessagePhoto((toast) => {
      toasts.push(toast);
    }),
  );
}

function picks(items: readonly PickedMedia[]): void {
  uploadFake.scriptPickPostMedia({ kind: 'picked', truncated: false, items });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  toasts = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useMessagePhoto', () => {
  it('a photo uploads at once', async () => {
    picks([photo(1, 2_345)]);
    answer(() => json(201, ticket(1)));
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    // The picker is asked in the same call, before any wait.
    expect(opsOf('pickPostMedia')).toBe(1);
    await flush();
    expect(ticketRequests()).toEqual([
      { kind: 'photo', purpose: 'message', contentType: 'image/jpeg', size: 2_345 },
    ]);
    expect(hook.result.current.attachment).toEqual({
      previewUri: 'blob:fixture-1',
      status: 'ready',
    });

    let handed: ReturnType<typeof hook.result.current.handOff> = null;
    act(() => {
      handed = hook.result.current.handOff('01890000-0000-7000-8000-000000005299');
    });
    expect(handed).toEqual({
      uploadKey: 'incoming/fixture/photo-1.jpg',
      uri: 'blob:fixture-1',
      width: 1080,
      height: 810,
    });
    expect(hook.result.current.attachment).toBeNull();
    expect(toasts).toEqual([]);

    // The handed-off files are freed once, when the send ends.
    const before = opsOf('release');
    releaseLocalPhoto('01890000-0000-7000-8000-000000005299');
    releaseLocalPhoto('01890000-0000-7000-8000-000000005299');
    expect(opsOf('release')).toBe(before + 1);
  });

  it('hands off nothing unless ready', async () => {
    picks([photo(1)]);
    answer(() => ({ kind: 'hang' }));
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(hook.result.current.attachment).toEqual({
      previewUri: 'blob:fixture-1',
      status: 'uploading',
    });
    let handed: ReturnType<typeof hook.result.current.handOff> = null;
    act(() => {
      handed = hook.result.current.handOff('01890000-0000-7000-8000-000000005298');
    });
    expect(handed).toBeNull();
    expect(hook.result.current.attachment?.status).toBe('uploading');
  });

  it('extra photos are released', async () => {
    picks([photo(1), photo(2), photo(3)]);
    answer(() => json(201, ticket(1)));
    const release = vi.spyOn(upload, 'release');
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(release).toHaveBeenCalledWith([photo(2), photo(3)]);
    expect(hook.result.current.attachment).toEqual({
      previewUri: 'blob:fixture-1',
      status: 'ready',
    });
  });

  it('video is refused', async () => {
    picks([VIDEO]);
    const release = vi.spyOn(upload, 'release');
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(toasts).toEqual([{ kind: 'photoOnly' }]);
    expect(release).toHaveBeenCalledWith([VIDEO]);
    expect(hook.result.current.attachment).toBeNull();
    expect(ticketRequests()).toEqual([]);
    expect(opsOf('preparePhoto')).toBe(0);

    uploadFake.scriptPickPostMedia({ kind: 'invalid_selection', reason: 'mixed' });
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(toasts).toEqual([{ kind: 'photoOnly' }, { kind: 'photoOnly' }]);
    expect(ticketRequests()).toEqual([]);
  });

  it('denied library', async () => {
    uploadFake.scriptPickPostMedia({ kind: 'denied', state: 'denied' });
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(toasts).toEqual([{ kind: 'upload', copy: 'photosBlocked' }]);
    expect(hook.result.current.attachment).toBeNull();
  });

  it('a cancelled pick changes nothing', async () => {
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(toasts).toEqual([]);
    expect(hook.result.current.attachment).toBeNull();
  });

  it('prepare refusals', async () => {
    for (const [reason, copy] of [
      ['photo_too_large', 'photoTooLarge'],
      ['unsupported_format', 'unsupportedFormat'],
    ] as const) {
      toasts = [];
      uploadFake.scriptPrepare({ kind: 'rejected', reason });
      picks([photo(1)]);
      const hook = render();
      act(() => {
        hook.result.current.pick();
      });
      await flush();
      expect(toasts).toEqual([{ kind: 'upload', copy }]);
      expect(hook.result.current.attachment).toBeNull();
      expect(ticketRequests()).toEqual([]);
      hook.unmount();
    }
    toasts = [];
    uploadFake.scriptPrepare({ kind: 'failed', code: 'upload.decode_failed' });
    picks([photo(1)]);
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(toasts).toEqual([{ kind: 'upload', copy: 'prepareFailed' }]);
    expect(hook.result.current.attachment).toBeNull();
  });

  it('expired once, then sent', async () => {
    picks([photo(1)]);
    answer((callIndex) => json(201, ticket(callIndex + 1)));
    uploadFake.scriptSend({ kind: 'expired' });
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(ticketRequests()).toHaveLength(2);
    expect(hook.result.current.attachment?.status).toBe('ready');
    let handed: ReturnType<typeof hook.result.current.handOff> = null;
    act(() => {
      handed = hook.result.current.handOff('01890000-0000-7000-8000-000000005297');
    });
    expect(handed).toMatchObject({ uploadKey: 'incoming/fixture/photo-2.jpg' });
    hook.unmount();

    // Twice expired: the attachment fails.
    picks([photo(2)]);
    uploadFake.scriptSend({ kind: 'expired' });
    uploadFake.scriptSend({ kind: 'expired' });
    const again = render();
    act(() => {
      again.result.current.pick();
    });
    await flush();
    expect(again.result.current.attachment).toEqual({
      previewUri: 'blob:fixture-2',
      status: 'failed',
    });
    expect(toasts).toEqual([{ kind: 'upload', copy: 'failed' }]);
  });

  it('network failure', async () => {
    picks([photo(1)]);
    answer(() => json(201, ticket(1)));
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(hook.result.current.attachment?.status).toBe('failed');
    expect(toasts).toEqual([{ kind: 'upload', copy: 'failed' }]);

    // A failed photo is removed and chosen again.
    act(() => {
      hook.result.current.remove();
    });
    expect(hook.result.current.attachment).toBeNull();
  });

  it('a refused upload fails', async () => {
    picks([photo(1)]);
    answer(() => json(201, ticket(1)));
    uploadFake.scriptSend({ kind: 'refused', status: 403 });
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(hook.result.current.attachment?.status).toBe('failed');
    expect(toasts).toEqual([{ kind: 'upload', copy: 'failed' }]);
  });

  it('uploads paused', async () => {
    picks([photo(1)]);
    answer(() => apiError(403, 'uploads_paused'));
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(hook.result.current.attachment?.status).toBe('failed');
    expect(toasts).toEqual([{ kind: 'error', code: 'uploads_paused' }]);
    expect(opsOf('send')).toBe(0);
  });

  it('remove aborts', async () => {
    picks([photo(1)]);
    answer(() => json(201, ticket(1)));
    let signal: AbortSignal | null = null;
    vi.spyOn(upload, 'send').mockImplementation(
      (_file, _ticket, opts) =>
        new Promise<SendOutcome>((resolve) => {
          signal = opts.signal;
          opts.signal.addEventListener('abort', () => {
            resolve({ kind: 'cancelled' });
          });
        }),
    );
    const release = vi.spyOn(upload, 'release');
    const hook = render();
    act(() => {
      hook.result.current.pick();
    });
    await flush();
    expect(hook.result.current.attachment?.status).toBe('uploading');
    expect(signal).not.toBeNull();

    act(() => {
      hook.result.current.remove();
    });
    await flush();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    // The picked photo and its prepared file.
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.calls[0]?.[0]).toHaveLength(2);
    expect(hook.result.current.attachment).toBeNull();
    expect(toasts).toEqual([]);
  });
});
