import { SOURCE_CREDITS } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { renderHookWithClient } from '@/test/render-hook';

import { useSettingsAboutViewModel } from './use-settings-about-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const LEGAL = [
  { id: 'privacy', url: 'http://api.test/privacy' },
  { id: 'terms', url: 'http://api.test/terms' },
  { id: 'contentPolicy', url: 'http://api.test/content-policy' },
];

let stub: ApiStub;

function probe(reply: StubReply): void {
  stub.use([{ method: 'GET', path: '/v1/corrections', reply }]);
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
  probe(apiError(404, 'not_found'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  queryClientFake.reset();
});

describe('useSettingsAboutViewModel', () => {
  it('lists the three legal pages in order', async () => {
    sessionFake.setApiOrigin('http://api.test');
    const { result } = renderHookWithClient(() => useSettingsAboutViewModel());
    await settle();
    expect(result.current.links).toEqual(LEGAL);
  });

  it('lists the source credits in order', () => {
    sessionFake.setClient({ platform: 'web', appVersion: '1.4.2', header: 'web/1.4.2' });
    const { result } = renderHookWithClient(() => useSettingsAboutViewModel());
    expect(result.current.sources).toEqual(SOURCE_CREDITS);
    expect(result.current.sources.map((source) => source.name)).toEqual(
      SOURCE_CREDITS.map((source) => source.name),
    );
    expect(result.current.sources.length).toBeGreaterThan(0);
    expect(result.current.appVersion).toBe('1.4.2');
  });

  it('opens a link outside the app', () => {
    const { result } = renderHookWithClient(() => useSettingsAboutViewModel());
    act(() => {
      result.current.onOpen('http://api.test/terms');
    });
    expect(linksFake.calls).toEqual([{ op: 'openExternal', url: 'http://api.test/terms' }]);
  });

  it('rows only on 200', async () => {
    probe(json(200, { items: [], nextCursor: null }));
    const shown = renderHookWithClient(() => useSettingsAboutViewModel());
    // While the probe loads, neither row.
    expect(shown.result.current.links).toEqual(LEGAL);
    await settle();
    expect(shown.result.current.links).toEqual([
      ...LEGAL,
      { id: 'howWeCount', url: '/how-we-count' },
      { id: 'corrections', url: '/corrections' },
    ]);
    expect(stub.requests.map((request) => request.query)).toEqual([{ limit: '1' }]);
    shown.unmount();

    for (const reply of [apiError(404, 'not_found'), { kind: 'network_error' } as const]) {
      probe(reply);
      const hidden = renderHookWithClient(() => useSettingsAboutViewModel());
      await settle();
      expect(hidden.result.current.links).toEqual(LEGAL);
      hidden.unmount();
    }

    probe({ kind: 'hang' });
    const loading = renderHookWithClient(() => useSettingsAboutViewModel());
    await settle();
    expect(loading.result.current.links).toEqual(LEGAL);
  });

  it('reads once per visit: no read on focus or reconnect, and again on a new visit', async () => {
    probe(json(200, { items: [], nextCursor: null }));
    const first = renderHookWithClient(() => useSettingsAboutViewModel());
    await settle();
    act(() => {
      queryClientFake.setFocused(false);
    });
    act(() => {
      queryClientFake.setFocused(true);
      queryClientFake.setOnline(false);
    });
    act(() => {
      queryClientFake.setOnline(true);
    });
    await settle();
    expect(stub.requests).toHaveLength(1);
    first.unmount();
    await settle();

    const second = renderHookWithClient(() => useSettingsAboutViewModel());
    expect(second.result.current.links).toEqual(LEGAL);
    await settle();
    expect(stub.requests).toHaveLength(2);
    expect(second.result.current.links).toHaveLength(5);
  });
});
