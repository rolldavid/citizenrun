import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReportTarget } from '@/lib/view-models/common.types';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useReportFlow } from './use-report-flow';

const TARGET: ReportTarget = { type: 'post', id: '01890000-0000-7000-8000-000000000711' };
const CREATED = json(201, { id: '01890000-0000-7000-8000-000000000741' });

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(answer: StubReply): void {
  stub.use([{ method: 'POST', path: '/v1/reports', reply: answer }]);
}

/** Holds every request until the returned function is called. */
function holdRequests(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    await gate;
    return stubbed(input, init);
  });
  return release;
}

function mount() {
  return renderHookWithClient(() => useReportFlow());
}

type Hook = ReturnType<typeof mount>;

function openAndSend(hook: Hook, note: string | null): void {
  act(() => {
    hook.result.current.onOpen(TARGET);
  });
  act(() => {
    hook.result.current.onSubmit({ reason: 'spam', note });
  });
}

describe('useReportFlow', () => {
  it('sends the reason and the trimmed note', async () => {
    reply(CREATED);
    const hook = mount();

    openAndSend(hook, '  x  ');

    await waitFor(() => {
      expect(hook.result.current.status).toBe('sent');
    });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'POST',
      path: '/v1/reports',
      body: { targetType: 'post', targetId: TARGET.id, reason: 'spam', note: 'x' },
    });
  });

  it('an empty note is sent as null', async () => {
    reply(CREATED);
    const hook = mount();

    openAndSend(hook, '   ');
    await waitFor(() => {
      expect(hook.result.current.status).toBe('sent');
    });
    openAndSend(hook, null);
    await waitFor(() => {
      expect(stub.requests).toHaveLength(2);
    });

    expect(stub.requests.map((request) => request.body)).toEqual([
      { targetType: 'post', targetId: TARGET.id, reason: 'spam', note: null },
      { targetType: 'post', targetId: TARGET.id, reason: 'spam', note: null },
    ]);
  });

  it('never sends a note longer than the limit', async () => {
    reply(CREATED);
    const hook = mount();

    openAndSend(hook, 'x'.repeat(1001));
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toEqual([]);
    expect(hook.result.current.status).toBe('idle');
  });

  it('shows sent after the answer', async () => {
    reply(CREATED);
    const release = holdRequests();
    const hook = mount();

    openAndSend(hook, null);
    expect(hook.result.current.status).toBe('sending');
    expect(hook.result.current.target).toEqual(TARGET);

    release();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('sent');
    });
    expect(hook.result.current.target).toEqual(TARGET);
    expect(hook.result.current.errorCode).toBeNull();
  });

  it.each([
    ['office_discussion', 'office'],
    ['person_discussion', 'person'],
  ] as const)(
    'reports the discussion of a page by what the page is about (%s)',
    async (type, kind) => {
      const path = `/v1/discussions/${kind}/${TARGET.id}/report`;
      stub.use([{ method: 'POST', path, reply: json(202, { received: true }) }]);
      const hook = mount();
      act(() => {
        hook.result.current.onOpen({ type, id: TARGET.id });
      });
      act(() => {
        hook.result.current.onSubmit({ reason: 'impersonation', note: ' x ' });
      });
      await waitFor(() => {
        expect(hook.result.current.status).toBe('sent');
      });
      expect(stub.requests).toMatchObject([{ path, body: { reason: 'impersonation', note: 'x' } }]);
    },
  );

  it('keeps the error code', async () => {
    reply(apiError(429, 'rate_limited', { retryAfterSeconds: 60 }));
    const hook = mount();

    openAndSend(hook, null);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('error');
    });
    expect(hook.result.current.errorCode).toBe('rate_limited');
    expect(hook.result.current.target).toEqual(TARGET);

    reply(apiError(500, 'internal'));
    act(() => {
      hook.result.current.onSubmit({ reason: 'spam', note: null });
    });
    await waitFor(() => {
      expect(hook.result.current.errorCode).toBe('internal');
    });
    expect(hook.result.current.status).toBe('error');
  });

  it('sends nothing while sending or offline', async () => {
    reply(CREATED);
    const release = holdRequests();
    const hook = mount();

    openAndSend(hook, null);
    act(() => {
      hook.result.current.onSubmit({ reason: 'threat', note: null });
    });
    release();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('sent');
    });
    expect(stub.requests).toHaveLength(1);

    queryClientFake.setOnline(false);
    const offline = mount();
    openAndSend(offline, null);
    await act(async () => {
      await Promise.resolve();
    });
    expect(stub.requests).toHaveLength(1);
    expect(offline.result.current.status).toBe('idle');

    // Nothing is sent without a target either.
    queryClientFake.setOnline(true);
    const closed = mount();
    act(() => {
      closed.result.current.onSubmit({ reason: 'spam', note: null });
    });
    expect(stub.requests).toHaveLength(1);
  });

  it('closing forgets the target', async () => {
    reply(CREATED);
    const release = holdRequests();
    const hook = mount();

    openAndSend(hook, 'x');
    act(() => {
      hook.result.current.onClose();
    });
    expect(hook.result.current).toMatchObject({ target: null, status: 'idle', errorCode: null });

    // An answer that comes after closing changes nothing.
    release();
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(hook.result.current).toMatchObject({ target: null, status: 'idle', errorCode: null });
  });
});
