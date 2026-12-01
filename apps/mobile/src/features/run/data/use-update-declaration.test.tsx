import type { DeclarationDetail } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListOfficeDeclarationsInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useDeclarationForms } from './use-declaration-forms';
import { bodyOf, useUpdateDeclaration } from './use-update-declaration';
import type { DeclarationChange } from './use-update-declaration';

const OFFICE = fixtureOfficeSummary();
const DETAIL: DeclarationDetail = fixtureDeclarationDetail(OFFICE);
const ID = DETAIL.declaration.id;
const PATH = `/v1/declarations/${ID}`;
const FORMS_PATH = `/v1/declarations/${ID}/forms`;
const DECLARATION_KEY = getGetDeclarationQueryKey(ID);
const OFFICE_KEY = getGetOfficeQueryKey(OFFICE.slug);
const OFFICE_DECLARATIONS_KEY = getListOfficeDeclarationsInfiniteQueryKey(OFFICE.id, { limit: 50 });

function answered(stepsDone: number): DeclarationDetail {
  return { ...DETAIL, declaration: { ...DETAIL.declaration, stepsDone } };
}

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Holds the first PATCH's answer until `release` is called; the request itself is recorded at once. */
function holdFirstPatch(): { release: () => void } {
  const inner = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = inner(input, init);
    if (!held && init?.method === 'PATCH') {
      held = true;
      await gate;
    }
    return response;
  });
  return {
    release: () => {
      release();
    },
  };
}

function patches(): unknown[] {
  return stub.requests.filter((request) => request.method === 'PATCH').map((r) => r.body);
}

function renderUpdate() {
  return renderHookWithClient(() =>
    useUpdateDeclaration({ declarationId: ID, officeId: OFFICE.id, officeSlug: OFFICE.slug }),
  );
}

describe('useUpdateDeclaration', () => {
  it('one key per change', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, DETAIL) }]);
    const { result } = renderUpdate();
    const changes: DeclarationChange[] = [
      { kind: 'step', stepId: 'collect_signatures', done: true },
      { kind: 'ballotLine', line: null },
      { kind: 'public', isPublic: true },
      { kind: 'alerts', nameInAlerts: false },
      { kind: 'petition', collected: 120 },
      { kind: 'filed', filed: true },
    ];
    for (const change of changes) {
      act(() => {
        result.current.change(change);
      });
      await waitFor(() => {
        expect(result.current.saving).toBeNull();
      });
    }
    expect(
      stub.requests.every((request) => request.path === PATH || request.method === 'GET'),
    ).toBe(true);
    expect(patches()).toEqual([
      { steps: { collect_signatures: true } },
      { ballotLine: null },
      { isPublic: true },
      { nameInAlerts: false },
      { petitionCollected: 120 },
      { filed: true },
    ]);
    expect(changes.map(bodyOf).map((body) => Object.keys(body).length)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('the answer replaces the cached plan', async () => {
    const answer = answered(1);
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, answer) }]);
    const { result, client } = renderUpdate();
    client.setQueryData(DECLARATION_KEY, DETAIL);
    act(() => {
      result.current.change({ kind: 'step', stepId: 'check_eligibility', done: true });
    });
    await waitFor(() => {
      expect(result.current.saving).toBeNull();
    });
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(answer);
  });

  it('not optimistic', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, answered(1)) }]);
    const { release } = holdFirstPatch();
    const { result, client } = renderUpdate();
    client.setQueryData(DECLARATION_KEY, DETAIL);
    act(() => {
      result.current.change({ kind: 'step', stepId: 'check_eligibility', done: true });
    });
    await waitFor(() => {
      expect(patches()).toHaveLength(1);
    });
    expect(result.current.saving).toBe('step');
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(DETAIL);
    release();
    await waitFor(() => {
      expect(result.current.saving).toBeNull();
    });
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(answered(1));
  });

  it('changes are sent in order', async () => {
    const replies: StubReply[] = [json(200, answered(1)), json(200, answered(2))];
    stub.use([
      {
        method: 'PATCH',
        path: PATH,
        reply: (_request, index) => replies[Math.min(index, 1)] ?? json(500, null),
      },
    ]);
    const { release } = holdFirstPatch();
    const { result, client } = renderUpdate();
    act(() => {
      result.current.change({ kind: 'step', stepId: 'step_a', done: true });
      result.current.change({ kind: 'step', stepId: 'step_b', done: true });
    });
    await waitFor(() => {
      expect(patches()).toHaveLength(1);
    });
    // The second change waits for the first answer.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(patches()).toHaveLength(1);
    expect(result.current.saving).toBe('step');
    release();
    await waitFor(() => {
      expect(result.current.saving).toBeNull();
    });
    expect(patches()).toEqual([{ steps: { step_a: true } }, { steps: { step_b: true } }]);
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(answered(2));
  });

  it('a new ballot line refetches the forms', async () => {
    stub.use([
      { method: 'PATCH', path: PATH, reply: json(200, DETAIL) },
      { method: 'GET', path: FORMS_PATH, reply: json(200, { items: [], nextCursor: null }) },
    ]);
    const { result } = renderHookWithClient(() => ({
      update: useUpdateDeclaration({
        declarationId: ID,
        officeId: OFFICE.id,
        officeSlug: OFFICE.slug,
      }),
      forms: useDeclarationForms(ID, true),
    }));
    const formReads = (): number =>
      stub.requests.filter((request) => request.method === 'GET' && request.path === FORMS_PATH)
        .length;
    await waitFor(() => {
      expect(result.current.forms.isSuccess).toBe(true);
    });
    expect(formReads()).toBe(1);
    act(() => {
      result.current.update.change({ kind: 'ballotLine', line: 'independent' });
    });
    await waitFor(() => {
      expect(formReads()).toBe(2);
    });
    expect(patches()).toEqual([{ ballotLine: 'independent' }]);
  });

  it('going public refreshes the office', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, DETAIL) }]);
    const { result, client } = renderUpdate();
    client.setQueryData(OFFICE_KEY, { id: OFFICE.id });
    client.setQueryData(OFFICE_DECLARATIONS_KEY, { pages: [], pageParams: [] });
    client.setQueryData(DECLARATION_KEY, DETAIL);
    act(() => {
      result.current.change({ kind: 'public', isPublic: true });
    });
    await waitFor(() => {
      expect(result.current.saving).toBeNull();
    });
    expect(client.getQueryState(OFFICE_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(OFFICE_DECLARATIONS_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(DECLARATION_KEY)?.isInvalidated).toBe(false);
  });

  it('a step leaves the office alone', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, DETAIL) }]);
    const { result, client } = renderUpdate();
    client.setQueryData(OFFICE_KEY, { id: OFFICE.id });
    act(() => {
      result.current.change({ kind: 'step', stepId: 'check_eligibility', done: true });
    });
    await waitFor(() => {
      expect(result.current.saving).toBeNull();
    });
    expect(client.getQueryState(OFFICE_KEY)?.isInvalidated).toBe(false);
  });

  it('a refusal is a code', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: apiError(422, 'public_limit') }]);
    const { result, client } = renderUpdate();
    client.setQueryData(DECLARATION_KEY, DETAIL);
    act(() => {
      result.current.change({ kind: 'public', isPublic: true });
    });
    await waitFor(() => {
      expect(result.current.errorCode).toBe('public_limit');
    });
    expect(result.current.saving).toBeNull();
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(DETAIL);
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, DETAIL) }]);
    act(() => {
      result.current.change({ kind: 'alerts', nameInAlerts: true });
    });
    expect(result.current.errorCode).toBeNull();
    await waitFor(() => {
      expect(result.current.saving).toBeNull();
    });
  });

  it('an ended declaration keeps its plan', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: apiError(422, 'declaration_ended') }]);
    const { result, client } = renderUpdate();
    client.setQueryData(DECLARATION_KEY, DETAIL);
    client.setQueryData(OFFICE_KEY, { id: OFFICE.id });
    act(() => {
      result.current.change({ kind: 'filed', filed: true });
    });
    await waitFor(() => {
      expect(result.current.errorCode).toBe('declaration_ended');
    });
    expect(client.getQueryState(DECLARATION_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(OFFICE_KEY)?.isInvalidated).toBe(false);
  });

  it('offline does nothing', async () => {
    stub.use([{ method: 'PATCH', path: PATH, reply: json(200, DETAIL) }]);
    queryClientFake.setOnline(false);
    const { result } = renderUpdate();
    act(() => {
      result.current.change({ kind: 'filed', filed: true });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(stub.requests).toHaveLength(0);
    expect(result.current.saving).toBeNull();
  });
});
