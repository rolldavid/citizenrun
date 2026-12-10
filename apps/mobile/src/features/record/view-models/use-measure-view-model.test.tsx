import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import type { MeasureReadyData, MeasureViewModel } from './measure.types';
import type { ItemFocus } from './shared.types';
import { useMeasureViewModel } from './use-measure-view-model';
import { measureDetail } from './vote-fixture-builders';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const MEASURE = measureDetail({ n: 101 });
const SLUG = MEASURE.slug;
const PATH = `/v1/measures/${SLUG}`;
const OFFICIAL = 'https://legislature.example.org/bills/zz-101';

let stub: ApiStub;

function answer(reply: StubRoute['reply'] = json(200, MEASURE), more: StubRoute[] = []): void {
  stub.use([{ method: 'GET', path: PATH, reply }, ...more]);
}

function gets(): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === 'GET');
}

function render(input: { slug?: string; focus?: ItemFocus } = {}) {
  return renderHookWithClient(() =>
    useMeasureViewModel({ slug: input.slug ?? SLUG, focus: input.focus ?? null }),
  );
}

function readyOf(vm: MeasureViewModel): MeasureReadyData {
  if (vm.status !== 'ready') {
    throw new Error(`expected ready, got ${vm.status}`);
  }
  return vm.data;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  });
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

describe('useMeasureViewModel', () => {
  it('an invalid slug is notFound with no request', async () => {
    answer();
    for (const slug of ['a'.repeat(161), 'ZZ-101', 'zz-101-']) {
      const hook = render({ slug });
      expect(hook.result.current).toEqual({ status: 'notFound' });
    }
    await settle();
    expect(stub.requests).toEqual([]);
  });

  it('a 404 is notFound', async () => {
    answer(apiError(404, 'not_found'));
    const hook = render();
    expect(hook.result.current).toEqual({ status: 'loading' });
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
  });

  it('a 400 is notFound', async () => {
    answer(apiError(400, 'invalid_request'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toEqual({ status: 'notFound' });
    });
  });

  it('another failure is the error state', async () => {
    answer(apiError(500, 'internal'));
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
  });

  it('ready passes the measure unchanged, with the focus and the method link', async () => {
    answer();
    const hook = render({ focus: { param: 'label', value: '1' } });
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const data = readyOf(hook.result.current);
    expect(data.measure).toEqual(MEASURE);
    expect(data.focus).toEqual({ param: 'label', value: '1' });
    expect(data.methodHref).toBe('/how-we-count#record');
    expect(data.publicPage).toBeNull();
    expect(data.share).not.toBeNull();
    expect(data.shareMenu.open).toBe(false);
  });

  it('a held report refetches E-REC-03', async () => {
    setSessionPresence('present');
    answer(json(200, MEASURE), [
      {
        method: 'POST',
        path: '/v1/record-reports',
        reply: json(201, { id: 'r1', held: true, dueAt: '2026-11-23T17:00:00.000Z' }),
      },
    ]);
    const hook = render();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(gets()).toHaveLength(1);
    const label = MEASURE.labels[0];
    if (label === undefined) throw new Error('the measure has a label');
    act(() => {
      readyOf(hook.result.current).report.onOpen({ ...label.reportTarget, subject: 'ZZ 101' });
    });
    act(() => {
      readyOf(hook.result.current).report.onSubmit({
        reason: 'wrong_value',
        sourceUrl: OFFICIAL,
        note: null,
      });
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).report.status).toBe('sent');
    });
    await waitFor(() => {
      expect(gets()).toHaveLength(2);
    });
  });
});
