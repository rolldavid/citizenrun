import { PublicPageDataSchema } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { PublicPageChrome } from '@/features/nudges';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';

import { buildLanding } from './landing.build';
import type { LandingInput } from './landing.build';
import { LANDING_OFFICES } from './__fixtures__/landing-offices';
import * as fixtures from './landing.fixtures';

// The navigation helpers load expo-router and expo-constants, which a unit test cannot import.
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const APP_STORE_URL = 'https://store.example.test/apple-app';
const PLAY_STORE_URL = 'https://store.example.test/google-app';

const CLERK = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000700001',
  slug: 'wren-county-clerk',
  title: 'County Clerk',
});
const COUNCIL = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000700002',
  slug: 'alder-city-council',
  title: 'City Council Member',
  level: 'local',
});

function chrome(overrides: Partial<PublicPageChrome> = {}): PublicPageChrome {
  return {
    signUpHref: '/sign-in',
    onOpenInApp: () => {},
    onReady: () => {},
    qr: {
      open: false,
      matrix: null,
      appStoreUrl: APP_STORE_URL,
      playStoreUrl: PLAY_STORE_URL,
      onOpenStore: () => {},
      onClose: () => {},
    },
    ...overrides,
  };
}

function input(overrides: Partial<LandingInput> = {}): LandingInput {
  return {
    data: { offices: [CLERK, COUNCIL] },
    next: null,
    appStoreUrl: APP_STORE_URL,
    playStoreUrl: PLAY_STORE_URL,
    publicPage: chrome(),
    askForAccount: () => {},
    openStore: () => {},
    ...overrides,
  };
}

describe('buildLanding', () => {
  it('offices become entries', () => {
    const { sample } = buildLanding(input());
    expect(sample).not.toBeNull();
    expect(sample?.map((entry) => entry.office)).toEqual([CLERK, COUNCIL]);
    const [first, second] = sample ?? [];
    expect(first?.href).toBe('/office/wren-county-clerk');
    expect(second?.href).toBe('/office/alder-city-council');
    expect(first?.itemKey).toBe(`office:${CLERK.id}`);
    expect(second?.itemKey).toBe(`office:${COUNCIL.id}`);
    for (const entry of sample ?? []) {
      expect(entry.actions.runState).toBe('idle');
      expect(entry.actions.runUnavailable).toBeNull();
      expect(entry.actions.following).toBe(false);
      expect(entry.actions.bookmarked).toBe(false);
    }
  });

  it('every action asks for an account and names the office', () => {
    const askForAccount = vi.fn<LandingInput['askForAccount']>();
    const { sample } = buildLanding(input({ askForAccount }));
    const actions = sample?.[0]?.actions;
    actions?.onRun();
    actions?.onToggleFollow();
    actions?.onToggleBookmark();
    const target = { officeId: CLERK.id, slug: 'wren-county-clerk' };
    expect(askForAccount.mock.calls).toEqual([
      [{ kind: 'run', ...target }],
      [{ kind: 'follow_office', ...target }],
      [{ kind: 'bookmark_office', ...target }],
    ]);
  });

  it('no page data, no sample', () => {
    expect(buildLanding(input({ data: null })).sample).toBeNull();
    const empty: readonly OfficeSummary[] = [];
    expect(buildLanding(input({ data: { offices: empty } })).sample).toBeNull();
  });

  it('next is carried and made safe', () => {
    const cases: readonly [string | null, string][] = [
      [null, '/sign-in'],
      ['/explore', '/sign-in?next=%2Fexplore'],
      ['//evil.example/x', '/sign-in'],
      ['https://evil.example/', '/sign-in'],
    ];
    for (const [next, expected] of cases) {
      const vm = buildLanding(
        input({ next, publicPage: chrome({ signUpHref: '/sign-in?next=%2F' }) }),
      );
      expect(vm.signUpHref).toBe(expected);
      expect(vm.publicPage.signUpHref).toBe(vm.signUpHref);
    }
  });

  it('store links open outside', () => {
    const openStore = vi.fn<(url: string) => void>();
    const both = buildLanding(input({ openStore }));
    expect(both.stores.appStoreUrl).toBe(APP_STORE_URL);
    expect(both.stores.playStoreUrl).toBe(PLAY_STORE_URL);
    both.stores.onOpen('apple');
    expect(openStore.mock.calls).toEqual([[APP_STORE_URL]]);
    both.stores.onOpen('google');
    expect(openStore.mock.calls).toEqual([[APP_STORE_URL], [PLAY_STORE_URL]]);

    openStore.mockClear();
    const noPlay = buildLanding(input({ openStore, playStoreUrl: null }));
    noPlay.stores.onOpen('google');
    expect(openStore).not.toHaveBeenCalled();
    noPlay.stores.onOpen('apple');
    expect(openStore.mock.calls).toEqual([[APP_STORE_URL]]);
  });

  it('the footer keeps the chrome', () => {
    const publicPage = chrome({ onOpenInApp: vi.fn(), onReady: vi.fn() });
    const vm = buildLanding(input({ publicPage }));
    expect(vm.publicPage.onOpenInApp).toBe(publicPage.onOpenInApp);
    expect(vm.publicPage.onReady).toBe(publicPage.onReady);
    expect(vm.publicPage.qr).toBe(publicPage.qr);
  });
});

describe('the landing fixtures', () => {
  it('are twelve distinct offices the page data would carry', () => {
    expect(LANDING_OFFICES).toHaveLength(12);
    expect(new Set(LANDING_OFFICES.map((office) => office.id)).size).toBe(12);
    expect(new Set(LANDING_OFFICES.map((office) => office.slug)).size).toBe(12);
    const page = {
      v: 1,
      route: 'landing',
      params: {},
      mode: 'initial',
      data: { offices: LANDING_OFFICES },
    };
    expect(PublicPageDataSchema.safeParse(page).success).toBe(true);
  });

  it('show every level, many states and the not-known forms', () => {
    const levels = new Set(LANDING_OFFICES.map((office) => office.level));
    for (const level of ['local', 'county', 'state', 'special'] as const) {
      expect(levels.has(level)).toBe(true);
    }
    expect(new Set(LANDING_OFFICES.map((office) => office.state)).size).toBeGreaterThanOrEqual(6);
    const payNotKnown = LANDING_OFFICES.filter(
      (office) => office.payAnnualCents === null && office.payAmountCents === null,
    );
    expect(payNotKnown).toHaveLength(3);
    for (const office of payNotKnown) {
      expect(office.fieldMeta.payAnnualCents).toBeUndefined();
    }
    expect(LANDING_OFFICES.some((office) => office.easeConfidence === 'low')).toBe(true);
    // Invented places only.
    for (const office of LANDING_OFFICES) {
      expect(office.jurisdiction.name.startsWith('Fixture ')).toBe(true);
      expect(office.viewer).toEqual({
        following: false,
        bookmarked: false,
        running: false,
        declarationId: null,
      });
    }
  });

  it('cover the five states', () => {
    expect(fixtures.landingSample.sample).toHaveLength(12);
    expect(fixtures.landingSample.signUpHref).toBe('/sign-in');
    expect(fixtures.landingSample.publicPage.signUpHref).toBe('/sign-in');
    expect(fixtures.landingSample.publicPage.qr.open).toBe(false);
    expect(fixtures.landingSample.stores.appStoreUrl).toBe(APP_STORE_URL);
    expect(fixtures.landingSample.stores.playStoreUrl).toBe(PLAY_STORE_URL);

    expect(fixtures.landingNoSample.sample).toBeNull();

    expect(fixtures.landingNoStores.stores.appStoreUrl).toBeNull();
    expect(fixtures.landingNoStores.stores.playStoreUrl).toBeNull();
    expect(fixtures.landingNoStores.publicPage.qr.appStoreUrl).toBeNull();
    expect(fixtures.landingNoStores.publicPage.qr.playStoreUrl).toBeNull();

    expect(fixtures.landingNext.signUpHref).toBe('/sign-in?next=%2Fexplore');
    expect(fixtures.landingNext.publicPage.signUpHref).toBe('/sign-in?next=%2Fexplore');

    expect(fixtures.landingFontsPending).not.toBe(fixtures.landingSample);
    expect(fixtures.landingFontsPending).toEqual(fixtures.landingSample);
  });
});
