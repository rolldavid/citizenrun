import type { OfficeDetailPublic, PublicPageData } from '@citizenrun/shared';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { setViewerPresence } from '@/lib/viewer';
import { linksFake } from '@/test/platform/links';

import { useShowLanding } from './use-show-landing';

const LANDING_PAGE: PublicPageData = {
  v: 1,
  route: 'landing',
  params: {},
  mode: 'initial',
  data: { offices: [fixtureOfficeSummary()] },
};

// The hook reads only the page data's route, so the office body is a stand-in.
const OFFICE_PAGE: PublicPageData = {
  v: 1,
  route: 'office',
  params: { slug: 'x' },
  mode: 'placeholder',
  data: { slug: 'x' } as unknown as OfficeDetailPublic,
};

function showsWith(page: PublicPageData | null): boolean {
  resetPublicPageDataForTests();
  linksFake.scriptPublicPageData(page);
  const { result, unmount } = renderHook(() => useShowLanding());
  const shown = result.current;
  unmount();
  return shown;
}

beforeEach(() => {
  resetPublicPageDataForTests();
  setViewerPresence('unknown');
});

describe('useShowLanding', () => {
  it('phones never show it', () => {
    linksFake.appPromotionSupported = false;
    setViewerPresence('signedOut');
    expect(showsWith(LANDING_PAGE)).toBe(false);
    expect(showsWith(null)).toBe(false);
  });

  it('signed in shows Home', () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    expect(showsWith(LANDING_PAGE)).toBe(false);
  });

  it('signed out shows the landing page', () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    expect(showsWith(null)).toBe(true);
  });

  it("the server's landing data decides while unknown", () => {
    linksFake.appPromotionSupported = true;
    expect(showsWith(LANDING_PAGE)).toBe(true);
    expect(showsWith(OFFICE_PAGE)).toBe(false);
    expect(showsWith(null)).toBe(false);
  });

  it('it follows presence', () => {
    linksFake.appPromotionSupported = true;
    const { result } = renderHook(() => useShowLanding());
    expect(result.current).toBe(false);
    act(() => {
      setViewerPresence('signedOut');
    });
    expect(result.current).toBe(true);
    act(() => {
      setViewerPresence('signedIn');
    });
    expect(result.current).toBe(false);
  });

  it('Home takes the page without the first view the server wrote for a visitor', () => {
    linksFake.appPromotionSupported = true;
    const removals = (): number =>
      linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
    const before = removals();
    setViewerPresence('signedOut');
    showsWith(LANDING_PAGE);
    expect(removals()).toBe(before);
    setViewerPresence('signedIn');
    showsWith(LANDING_PAGE);
    expect(removals()).toBe(before + 1);
  });
});
