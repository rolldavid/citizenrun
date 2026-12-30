import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Navigation from '@/lib/navigation';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { clearVisitorZip, visitorZip } from '@/lib/visitor-zip';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useLandingViewModel } from './use-landing-view-model';

const calls: string[] = [];
const page = vi.hoisted(() => ({ data: null as object | null }));

vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof Navigation>()),
  navigateTo: (path: string) => calls.push(`open ${path}`),
}));
vi.mock('@/lib/visitor-near', () => ({
  askWhereVisitorIs: () => calls.push('ask'),
}));
vi.mock('@/lib/public-page-data', () => ({
  takePublicPageData: () => (page.data === null ? null : { data: page.data }),
}));

const OFFICE = fixtureOfficeSummary();
const OPEN = { dms: true, rooms: true, activity: true };
let stub: ApiStub;

beforeEach(() => {
  calls.length = 0;
  page.data = null;
  configureTestApiClient();
  stub = installApiStub([
    {
      method: 'GET',
      path: '/v1/landing',
      reply: json(200, { offices: [OFFICE], strip: [], open: OPEN }),
    },
  ]);
});
afterEach(() => {
  clearVisitorZip();
  vi.unstubAllGlobals();
});

describe('what the landing shows', () => {
  it('promises nothing until the server has said what is open', async () => {
    const { result } = renderHookWithClient(() => useLandingViewModel());
    expect(result.current.steps).toEqual(['explore', 'offices', 'campaigns']);
    expect(result.current.office).toBeNull();
    await waitFor(() => {
      expect(result.current.steps).toEqual([
        'explore',
        'offices',
        'campaigns',
        'chats',
        'activity',
      ]);
    });
    expect(result.current.office?.id).toBe(OFFICE.id);
  });

  it('takes the answer from the page the server wrote and asks for nothing', () => {
    page.data = { offices: [OFFICE], open: { ...OPEN, activity: false } };
    const { result } = renderHookWithClient(() => useLandingViewModel());
    expect(result.current.steps).toEqual(['explore', 'offices', 'campaigns', 'chats']);
    expect(result.current.office?.id).toBe(OFFICE.id);
    expect(stub.requests).toEqual([]);
  });
});

describe('the ways from the landing into Explore', () => {
  it('asks for no position before a press', () => {
    renderHookWithClient(() => useLandingViewModel());
    expect(calls).toEqual([]);
  });

  it('opens Explore first and then asks where the visitor is', async () => {
    const { result } = renderHookWithClient(() => useLandingViewModel());
    act(() => {
      result.current.onExplore();
    });
    expect(calls).toEqual(['open /explore']);
    await waitFor(() => {
      expect(calls).toEqual(['open /explore', 'ask']);
    });
  });

  it('keeps a ZIP code in memory, out of the address, and asks for no position', () => {
    const { result } = renderHookWithClient(() => useLandingViewModel());
    expect(result.current.onZip('00034')).toBe(true);
    expect(visitorZip()).toBe('00034');
    expect(calls).toEqual(['open /explore']);
  });

  it('stays where it is for a text that is no ZIP code', () => {
    const { result } = renderHookWithClient(() => useLandingViewModel());
    expect(result.current.onZip('12')).toBe(false);
    expect(visitorZip()).toBeNull();
    expect(calls).toEqual([]);
  });
});
