import type { OfficeDetail } from '@citizenrun/shared';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { officeReady } from '../view-models/office.fixtures';
import { useOffice } from './use-office';

if (officeReady.status !== 'ready') {
  throw new Error('the officeReady fixture is ready');
}
const FIRST: OfficeDetail = officeReady.data.office;
const SECOND: OfficeDetail = {
  ...FIRST,
  id: '01890000-0000-7000-8000-000000000999',
  slug: `${FIRST.slug}-other`,
};

type Choice = { slug: string; issueId: string | null };

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    { method: 'GET', path: `/v1/offices/${FIRST.slug}`, reply: json(200, FIRST) },
    { method: 'GET', path: `/v1/offices/${SECOND.slug}`, reply: json(200, SECOND) },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useOffice', () => {
  it('keeps the shown office only while its own query changes, never for another office', async () => {
    const first: Choice = { slug: FIRST.slug, issueId: null };
    const hook = renderHookWithClient(
      (props: Choice) => useOffice(props.slug, props.issueId, null),
      {
        initialProps: first,
      },
    );
    await waitFor(() => {
      expect(hook.result.current.data?.id).toBe(FIRST.id);
    });

    // The same office with an issue chosen: the page shown stays while the refetch runs.
    hook.rerender({ slug: FIRST.slug, issueId: 'climate' });
    expect(hook.result.current.data?.id).toBe(FIRST.id);
    expect(hook.result.current.isPlaceholderData).toBe(true);
    await waitFor(() => {
      expect(hook.result.current.isPlaceholderData).toBe(false);
    });

    // Another office: nothing of the first is shown as if it were the second.
    hook.rerender({ slug: SECOND.slug, issueId: null });
    expect(hook.result.current.data).toBeUndefined();
    expect(hook.result.current.isPending).toBe(true);
    await waitFor(() => {
      expect(hook.result.current.data?.id).toBe(SECOND.id);
    });
    expect(stub.requests.map((request) => request.path)).toEqual([
      `/v1/offices/${FIRST.slug}`,
      `/v1/offices/${FIRST.slug}`,
      `/v1/offices/${SECOND.slug}`,
    ]);
  });
});
