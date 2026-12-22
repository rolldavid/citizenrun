import type { ExecutiveActionRowPage, PersonDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { GOVERNOR, executiveRow } from './depth-fixture-builders';
import type { RecordActionsReadyData, RecordActionsViewModel } from './record-actions.types';
import { personDetail } from './record-fixture-builders';
import { useRecordActions } from './use-record-actions';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const PERSON_PATH = `/v1/people/${GOVERNOR.slug}`;
const ACTIONS_PATH = `/v1/people/${GOVERNOR.id}/executive-actions`;
const PERSON: PersonDetail = personDetail({ person: GOVERNOR });

// Newest first as sent; the second page is older still.
const PAGE_ONE: ExecutiveActionRowPage = {
  items: [
    executiveRow({ kind: 'bill_signed', n: 141, date: '2026-05-12', title: 'Act 141' }),
    executiveRow({ kind: 'bill_vetoed', n: 139, date: '2026-05-08', title: 'Act 139' }),
  ],
  nextCursor: 'cursor-2',
};
const PAGE_TWO: ExecutiveActionRowPage = {
  items: [executiveRow({ kind: 'executive_order', n: 7, date: '2026-03-02', title: 'Order 7' })],
  nextCursor: null,
};

let stub: ApiStub;

function pages(request: RecordedRequest): StubReply {
  return json(200, request.query.cursor === 'cursor-2' ? PAGE_TWO : PAGE_ONE);
}

function answer(person: StubReply = json(200, PERSON), actions: StubReply | typeof pages = pages) {
  stub.use([
    { method: 'GET', path: PERSON_PATH, reply: person },
    { method: 'GET', path: ACTIONS_PATH, reply: actions },
  ]);
}

function render(issueId: string | null = null) {
  return renderHookWithClient(() => useRecordActions({ slug: GOVERNOR.slug, issueId }));
}

function readyOf(vm: RecordActionsViewModel): RecordActionsReadyData {
  if (vm.status !== 'ready') {
    throw new Error(`expected ready, got ${vm.status}`);
  }
  return vm.data;
}

function gets(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === path);
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  queryClientFake.reset();
  resetSessionPresence();
});

describe('useRecordActions', () => {
  it('pages 20 at a time, in the order sent', async () => {
    answer();
    const hook = render();
    expect(hook.result.current).toEqual({ status: 'loading' });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const first = readyOf(hook.result.current);
    expect(first.person).toEqual({
      name: GOVERNOR.name,
      slug: GOVERNOR.slug,
      href: `/c/${GOVERNOR.slug}`,
      recordHref: `/c/${GOVERNOR.slug}/record`,
    });
    expect(first.items.items).toEqual(PAGE_ONE.items);
    expect(first.items.status).toBe('ready');
    expect(gets(ACTIONS_PATH)[0]?.query).toEqual({ limit: '20' });
    act(() => {
      first.items.onEndReached();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).items.status).toBe('end');
    });
    expect(readyOf(hook.result.current).items.items).toEqual([
      ...PAGE_ONE.items,
      ...PAGE_TWO.items,
    ]);
    expect(gets(ACTIONS_PATH)[1]?.query).toEqual({ limit: '20', cursor: 'cursor-2' });
  });

  it('the issue the address names is carried, and no filter is sent', async () => {
    answer();
    const hook = render('climate');
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).issueId).toBe('climate');
    expect(gets(ACTIONS_PATH)[0]?.query).toEqual({ limit: '20' });
  });

  it('no such person is not found, and the list is never asked for', async () => {
    answer(apiError(404, 'not_found'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
    expect(gets(ACTIONS_PATH)).toEqual([]);
  });

  it('a person whose Record does not show is not found', async () => {
    answer(json(200, { ...PERSON, record: null }));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
    expect(gets(ACTIONS_PATH)).toEqual([]);
  });

  it("the list's 404 is not found", async () => {
    answer(json(200, PERSON), apiError(404, 'not_found'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
  });

  it('another failure is the error state with a retry', async () => {
    answer(json(200, PERSON), apiError(500, 'internal'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
    answer();
    act(() => {
      const vm = hook.result.current;
      if (vm.status === 'error') vm.onRetry();
    });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
  });
});
