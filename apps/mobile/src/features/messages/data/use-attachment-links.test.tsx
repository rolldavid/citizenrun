import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from '@/lib/session-generation';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';

import { saveAttachment, useAttachmentLinks } from './use-attachment-links';
import type { AttachmentLinkInput } from './chat-types';

const LINKS = '/v1/chat-attachments/links';
const START = Date.parse('2026-12-29T12:00:00.000Z');
const MINUTE = 60_000;

let stub: ApiStub;

const photo = (n: number): AttachmentLinkInput => ({
  attachmentId: `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`,
  variant: 'full',
});
const itemsOf = ({ body }: RecordedRequest): AttachmentLinkInput[] =>
  (body as { items: AttachmentLinkInput[] }).items;

/** Links that end after five minutes, each request with addresses of its own. */
function answer(instead: (at: number) => StubReply | null = () => null): void {
  stub.use([
    {
      method: 'POST',
      path: LINKS,
      reply: (request, at) =>
        instead(at) ??
        json(200, {
          links: itemsOf(request).map((item) => ({
            ...item,
            url: `https://media.example.test/${item.attachmentId}?${String(at)}`,
            expiresAt: new Date(Date.now() + 5 * MINUTE).toISOString(),
          })),
        }),
    },
  ]);
}
async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function shown(first: readonly AttachmentLinkInput[]) {
  let wanted = first;
  const hook = renderHookWithClient(() => useAttachmentLinks(wanted));
  await advance();
  return {
    links: () => hook.result.current,
    url: (n: number) => hook.result.current.urls[`${photo(n).attachmentId}:full`],
    show: async (next: readonly AttachmentLinkInput[]) => {
      wanted = next;
      hook.rerender();
      await advance();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(START);
  stub = installApiStub([]);
  configureTestApiClient();
  answer();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  shareFake.reset();
});

describe('the addresses of pictures on screen', () => {
  it('are asked for together and once, and anew when they have ended', async () => {
    const { url, show } = await shown([photo(1), photo(2)]);
    expect(stub.requests.map(itemsOf)).toEqual([[photo(1), photo(2)]]);
    await show([photo(2), photo(3)]);
    expect(stub.requests.map(itemsOf)[1]).toEqual([photo(3)]);
    const before = url(2);
    await advance(6 * MINUTE);
    await show([photo(2)]);
    expect(stub.requests).toHaveLength(3);
    expect(url(2)).not.toBe(before);
  });

  it('are asked for again after a failure, without a word', async () => {
    answer((at) => (at === 0 ? apiError(503, 'unavailable') : null));
    const { url } = await shown([photo(1)]);
    expect(url(1)).toBeUndefined();
    await advance(5_000);
    expect(url(1)).toBeDefined();
  });

  it('one that does not open is replaced at once where it had ended, and a few times at most', async () => {
    const { links, url } = await shown([photo(1)]);
    await advance(6 * MINUTE);
    const ended = url(1);
    act(() => {
      links().onBroken(photo(1));
    });
    await advance();
    expect(url(1)).not.toBe(ended);
    for (let n = 0; n < 8; n += 1) {
      act(() => {
        links().onBroken(photo(1));
      });
      await advance(5_000);
    }
    expect(stub.requests).toHaveLength(2 + 3);
  });
});

describe('saving a file', () => {
  const FILE = { id: photo(9).attachmentId, name: 'Agenda.pdf', contentType: 'application/pdf' };

  it('asks for its address at the press and hands it on, once for two presses', async () => {
    const first = saveAttachment(FILE);
    const second = saveAttachment(FILE);
    await advance();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(stub.requests).toHaveLength(1);
    expect(shareFake.saved()).toEqual([
      {
        url: `https://media.example.test/${FILE.id}?0`,
        fileName: 'Agenda.pdf',
        mimeType: 'application/pdf',
      },
    ]);
    // The next press has an address of its own: the first has ended.
    await saveAttachment(FILE);
    expect(stub.requests).toHaveLength(2);
  });

  it('says where it did not work, and nothing after a sign-out', async () => {
    answer(() => json(200, { links: [] }));
    expect(await saveAttachment(FILE)).toBe(false);
    answer(() => apiError(503, 'unavailable'));
    expect(await saveAttachment(FILE)).toBe(false);
    answer();
    shareFake.scriptSave(false);
    expect(await saveAttachment(FILE)).toBe(false);
    shareFake.reset();
    const late = saveAttachment(FILE);
    endSession();
    expect(await late).toBe(true);
    expect(shareFake.saved()).toEqual([]);
  });
});
