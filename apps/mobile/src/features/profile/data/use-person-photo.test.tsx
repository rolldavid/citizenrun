import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import { uploadFake } from '@/test/platform/upload';
import { renderHookWithClient } from '@/test/render-hook';

import { usePersonPhoto } from './use-person-photo';

const OWNER = { id: '01890000-0000-7000-8000-000000000111', slug: 'carol-wynn' };

beforeEach(() => {
  installApiStub([
    { method: 'POST', path: '/v1/uploads', reply: apiError(429, 'daily_limit_reached') },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function scriptPhoto(): void {
  uploadFake.scriptPick({
    kind: 'picked',
    items: [
      {
        kind: 'photo',
        previewUri: 'blob:fixture-picked',
        width: 4000,
        height: 3000,
        mimeType: 'image/jpeg',
        fileSize: 480_000,
      },
    ],
    truncated: false,
  });
}

const picks = (): number => uploadFake.calls.filter(({ op }) => op === 'pickAvatarPhoto').length;

it('a press before the code is here still ends at the picker, and a later one opens it at once', async () => {
  const hook = renderHookWithClient(() => usePersonPhoto(OWNER));
  scriptPhoto();
  act(() => {
    hook.result.current.choose();
  });
  await waitFor(() => {
    expect(hook.result.current.upload).toEqual({ status: 'failed', failure: 'rate_limited' });
  });
  expect(picks()).toBe(1);

  // The press opens the picker inside itself, with nothing awaited before it.
  scriptPhoto();
  act(() => {
    hook.result.current.choose();
    expect(picks()).toBe(2);
  });
  await waitFor(() => {
    expect(hook.result.current.upload.status).toBe('failed');
  });
});

it('does nothing on a page that is not the viewer’s own', () => {
  const hook = renderHookWithClient(() => usePersonPhoto(null));
  act(() => {
    hook.result.current.choose();
  });
  expect(picks()).toBe(0);
  expect(hook.result.current.upload).toEqual({ status: 'idle' });
});
