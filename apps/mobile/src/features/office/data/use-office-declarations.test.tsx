import type { PublicDeclarationView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useOfficeDeclarations } from './use-office-declarations';

const OFFICE_ID = '01890000-0000-7000-8000-000000000101';
const PATH = `/v1/offices/${OFFICE_ID}/declarations`;

function runner(n: number): PublicDeclarationView {
  const id = String(1700 + n).padStart(12, '0');
  return {
    id: `01890000-0000-7000-8000-${id}`,
    user: {
      id: `01890000-0000-7000-8001-${id}`,
      handle: `test_r${String(n).padStart(2, '0')}`,
      name: `Runner ${String(n).padStart(2, '0')} Fixture`,
      avatar: null,
      claimedPerson: null,
      viewer: { following: false },
    },
    office: {
      id: OFFICE_ID,
      slug: 'county-treasurer-wren',
      title: 'County Treasurer',
      state: 'ZZ',
      jurisdictionName: 'Fixture Wren County',
      retiredAt: null,
    },
    declaredAt: '2026-11-10T17:00:00.000Z',
  };
}

function runners(from: number, count: number): PublicDeclarationView[] {
  return Array.from({ length: count }, (_each, index) => runner(from + index));
}

const ALL = runners(1, 23);
const FIRST = ALL.slice(0, 20);

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function route(reply: (cursor: string | undefined, index: number) => StubReply): void {
  stub.use([
    { method: 'GET', path: PATH, reply: (request, index) => reply(request.query.cursor, index) },
  ]);
}

function pages() {
  return stub.requests.filter((request) => request.path === PATH);
}

function mount(first: readonly PublicDeclarationView[], total: number) {
  return renderHookWithClient(() => useOfficeDeclarations({ officeId: OFFICE_ID, first, total }));
}

function press(hook: ReturnType<typeof mount>): void {
  const onShowAll = hook.result.current.onShowAll;
  if (onShowAll === null) throw new Error('expected "Show all"');
  act(() => {
    onShowAll();
  });
}

describe('useOfficeDeclarations', () => {
  it('the first twenty come with the office', async () => {
    route(() => json(200, { items: ALL, nextCursor: null }));
    const hook = mount(FIRST, 23);

    expect(hook.result.current.entries).toEqual(FIRST);
    expect(hook.result.current.total).toBe(23);
    expect(hook.result.current.onShowAll).not.toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(stub.requests).toEqual([]);
  });

  it('show all pages the list', async () => {
    route(() => json(200, { items: ALL, nextCursor: null }));
    const hook = mount(FIRST, 23);

    press(hook);

    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(23);
    });
    // The list starts again from the top, so the first twenty are not repeated.
    expect(hook.result.current.entries).toEqual(ALL);
    expect(pages()).toHaveLength(1);
    expect(pages()[0]?.query).toEqual({ limit: '50' });
    expect(hook.result.current.onShowAll).toBeNull();
    expect(hook.result.current.total).toBe(23);
  });

  it('a second page', async () => {
    const many = runners(1, 70);
    route((cursor) =>
      cursor === 'page-2'
        ? json(200, { items: many.slice(50), nextCursor: null })
        : json(200, { items: many.slice(0, 50), nextCursor: 'page-2' }),
    );
    const hook = mount(many.slice(0, 20), 70);

    press(hook);
    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(50);
    });
    // One page at a time: the next waits for the next press.
    expect(pages()).toHaveLength(1);
    expect(hook.result.current.onShowAll).not.toBeNull();

    press(hook);
    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(70);
    });
    expect(pages()).toHaveLength(2);
    expect(pages()[1]?.query).toEqual({ limit: '50', cursor: 'page-2' });
    expect(hook.result.current.entries).toEqual(many);
    expect(hook.result.current.onShowAll).toBeNull();
  });

  it('a failed page keeps the rows and tries again', async () => {
    route((_cursor, index) =>
      index === 0 ? apiError(503, 'unavailable') : json(200, { items: ALL, nextCursor: null }),
    );
    const hook = mount(FIRST, 23);

    press(hook);
    await waitFor(() => {
      expect(pages()).toHaveLength(1);
    });
    await waitFor(() => {
      expect(hook.result.current.onShowAll).not.toBeNull();
    });
    expect(hook.result.current.entries).toEqual(FIRST);

    // The query settles before the press, so a press is a new attempt.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    press(hook);
    await waitFor(() => {
      expect(hook.result.current.entries).toEqual(ALL);
    });
    expect(pages()).toHaveLength(2);
    expect(hook.result.current.onShowAll).toBeNull();
  });

  it('nothing to show', () => {
    const two = runners(1, 2);
    const hook = mount(two, 2);
    expect(hook.result.current.entries).toEqual(two);
    expect(hook.result.current.onShowAll).toBeNull();
    expect(stub.requests).toEqual([]);
  });
});
