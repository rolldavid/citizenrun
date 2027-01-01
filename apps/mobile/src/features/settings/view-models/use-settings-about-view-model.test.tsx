import type * as Shared from '@citizenrun/shared';
import { BRAND, SOURCE_CREDITS } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { links } from '@/platform/links';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { renderHookWithClient } from '@/test/render-hook';

import { DOCUMENT_ORDER, DOCUMENT_PATHS } from './document-links';
import { useSettingsAboutViewModel } from './use-settings-about-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

// The owner's contacts, all null here, as before the owner gives any (OI-support-email and the rest).
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof Shared>();
  const contacts = Object.fromEntries(Object.keys(actual.BRAND.contacts).map((key) => [key, null]));
  return { ...actual, BRAND: { ...actual.BRAND, contacts } };
});

const LEGAL = [
  { id: 'privacy', url: 'http://api.test/privacy' },
  { id: 'terms', url: 'http://api.test/terms' },
  { id: 'contentPolicy', url: 'http://api.test/content-policy' },
  { id: 'childSafety', url: 'http://api.test/child-safety' },
  { id: 'deleteAccount', url: 'http://api.test/delete-account' },
  { id: 'dmca', url: 'http://api.test/dmca' },
  { id: 'support', url: 'http://api.test/support' },
  { id: 'reportIntimateImage', url: 'http://api.test/report-intimate-image' },
  { id: 'credits', url: 'http://api.test/credits' },
  { id: 'notices', url: 'http://api.test/notices.txt' },
];

let stub: ApiStub;

function probe(reply: StubReply): void {
  stub.use([{ method: 'GET', path: '/v1/corrections', reply }]);
}

/** The view-model's members that are not functions. */
function dataOnly(value: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, member]) => typeof member !== 'function'),
  );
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
  it('lists the nine server pages in order, then the notices', async () => {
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

  it('opens an absolute link outside the app', () => {
    const { result } = renderHookWithClient(() => useSettingsAboutViewModel());
    act(() => {
      result.current.onOpen('http://api.test/terms');
    });
    expect(linksFake.calls).toEqual([{ op: 'openExternal', url: 'http://api.test/terms' }]);
  });

  it('About lists the nine pages in order, then the notices', async () => {
    expect(Object.values(BRAND.contacts).every((value) => value === null)).toBe(true);
    for (const origin of ['', 'https://api.example.test']) {
      sessionFake.setApiOrigin(origin);
      const { result, unmount } = renderHookWithClient(() => useSettingsAboutViewModel());
      await settle();
      expect(result.current.links.map((link) => link.id)).toEqual(DOCUMENT_ORDER);
      for (const link of result.current.links) {
        const path = DOCUMENT_PATHS[link.id as (typeof DOCUMENT_ORDER)[number]];
        expect(link.url.endsWith(path)).toBe(true);
        expect(link.url).toBe(`${origin}${path}`);
      }
      unmount();
    }
  });

  it('onOpen opens the document', () => {
    sessionFake.setApiOrigin('');
    const { result } = renderHookWithClient(() => useSettingsAboutViewModel());
    act(() => {
      result.current.onOpen('/dmca');
    });
    expect(linksFake.calls).toEqual([{ op: 'followAppTarget', href: '/dmca' }]);
  });

  it('a failed open shows nothing', async () => {
    sessionFake.setApiOrigin('https://api.example.test');
    const open = vi.spyOn(links, 'openExternal').mockResolvedValueOnce('failed');
    const { result } = renderHookWithClient(() => useSettingsAboutViewModel());
    await settle();
    const before = dataOnly(result.current);
    const dmca = result.current.links.find((link) => link.id === 'dmca');
    expect(dmca?.url).toBe('https://api.example.test/dmca');
    let answer: unknown = 'not called';
    act(() => {
      const onOpen: (url: string) => unknown = result.current.onOpen;
      answer = onOpen(dmca?.url ?? '');
    });
    expect(answer).toBeUndefined();
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('https://api.example.test/dmca');
    await expect(open.mock.results[0]?.value).resolves.toBe('failed');
    expect(dataOnly(result.current)).toEqual(before);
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
    expect(second.result.current.links).toHaveLength(LEGAL.length + 2);
  });
});
