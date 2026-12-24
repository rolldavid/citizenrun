import { PublicPageDataSchema } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { PublicPageChrome } from '@/features/nudges';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';

import { buildLanding } from './landing.build';
import type { LandingInput } from './landing.build';
import { LANDING_OFFICES } from './__fixtures__/landing-offices';
import { LANDING_STRIP } from './__fixtures__/landing-strip';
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

const NO_ZIP: LandingInput['zip'] = {
  value: '',
  status: 'idle',
  onChange: () => {},
  onSubmit: () => {},
  onWholeCountry: () => {},
};

function input(overrides: Partial<LandingInput> = {}): LandingInput {
  return {
    data: { offices: [CLERK, COUNCIL] },
    highlights: null,
    highlightsPending: false,
    next: null,
    signedIn: false,
    zip: NO_ZIP,
    methodLinks: true,
    publicPage: chrome(),
    askForAccount: () => {},
    subjectOf: {
      office: (office) => ({
        kind: 'office',
        title: office.title,
        detail: null,
        illustration: null,
      }),
      candidate: ({ candidacy }) => ({
        kind: 'person',
        title: candidacy.person.name,
        detail: null,
        image: null,
      }),
    },
    ...overrides,
  };
}

/** The strip of the sample's fixture, as the server sends one. */
const STRIP = LANDING_STRIP;

describe('buildLanding', () => {
  it('the first office is the featured one and the rest are the row', () => {
    const vm = buildLanding(input());
    expect(vm.sample).toBe('ready');
    expect(vm.featured?.office).toBe(CLERK);
    expect(vm.featured?.href).toBe('/office/wren-county-clerk');
    expect(vm.featured?.itemKey).toBe(`office:${CLERK.id}`);
    expect(vm.featured?.actions).toMatchObject({
      runState: 'idle',
      runUnavailable: null,
      following: false,
      bookmarked: false,
    });
    expect(vm.soon.map((entry) => entry.office)).toEqual([COUNCIL]);
  });

  it('the row holds only offices with pay on record and a filing deadline ahead', () => {
    const offices = [
      CLERK,
      { ...COUNCIL, payKind: 'none' as const, payAnnualCents: 0 },
      { ...COUNCIL, payAnnualCents: null, payAmountCents: null },
      { ...COUNCIL, filingDeadline: null },
      { ...COUNCIL, filingStatus: 'closed' as const },
      COUNCIL,
    ];
    expect(buildLanding(input({ data: { offices } })).soon.map((entry) => entry.office)).toEqual([
      COUNCIL,
    ]);
  });

  it('every action asks for an account in place and says what it was about', () => {
    const askForAccount = vi.fn<LandingInput['askForAccount']>();
    const actions = buildLanding(input({ askForAccount })).featured?.actions;
    actions?.onRun();
    actions?.onToggleFollow();
    actions?.onToggleBookmark();
    const target = { officeId: CLERK.id, slug: 'wren-county-clerk' };
    const about = {
      subject: { kind: 'office', title: 'County Clerk', detail: null, illustration: null },
    };
    expect(askForAccount.mock.calls).toEqual([
      [{ kind: 'run', ...target }, about],
      [{ kind: 'follow_office', ...target }, about],
      [{ kind: 'bookmark_office', ...target }, about],
    ]);
  });

  it('asks the API for offices only where the page carried no answer', () => {
    const highlights = { offices: [COUNCIL], strip: [] };
    const moved = buildLanding(input({ data: null, highlights }));
    expect(moved.featured?.office).toBe(COUNCIL);
    expect(moved.sample).toBe('ready');
    expect(buildLanding(input({ data: null, highlightsPending: true })).sample).toBe('loading');
    expect(buildLanding(input({ data: null })).sample).toBe('none');
    // The one with the most of its sentence known stands first, as the server puts it.
    const known = { ...CLERK, hoursPerWeek: 12 };
    const unknown = { ...COUNCIL, hoursPerWeek: null };
    const both = buildLanding(
      input({ data: null, highlights: { offices: [unknown, known], strip: [] } }),
    );
    expect(both.featured?.office).toBe(known);
    // The server looked and found none: nothing takes the card's place later.
    const none = buildLanding(input({ data: { offices: [] }, highlights }));
    expect(none.sample).toBe('none');
    expect(none.featured).toBeNull();
    const waiting = buildLanding(input({ data: { offices: [] }, highlightsPending: true }));
    expect(waiting.sample).toBe('none');
  });

  it('two people to follow, and four pictures that draw neither of them again', () => {
    const askForAccount = vi.fn<LandingInput['askForAccount']>();
    const highlights = { offices: [], strip: [...STRIP] };
    const vm = buildLanding(input({ highlights, askForAccount }));
    expect(vm.people.map((person) => person.candidacy.person.name)).toEqual([
      'Dana Fixture',
      'Luis Fixture',
    ]);
    expect(vm.people[0]?.href).toBe('/c/dana-fixture');
    expect(
      vm.pictures.map((picture) =>
        picture.kind === 'post' ? 'post' : picture.candidacy.person.name,
      ),
    ).toEqual(['post', 'Renee Fixture', 'Tasha Fixture', 'Omar Fixture']);
    vm.people[0]?.onFollow();
    expect(askForAccount.mock.calls).toEqual([
      [
        {
          kind: 'follow_person',
          personId: vm.people[0]?.candidacy.person.id,
          slug: 'dana-fixture',
        },
        { subject: { kind: 'person', title: 'Dana Fixture', detail: null, image: null } },
      ],
    ]);
  });

  it('leaves out a post with no picture and a person with no page', () => {
    const strip = STRIP.map((item) =>
      item.kind === 'post'
        ? { ...item, post: { ...item.post, media: [] } }
        : {
            ...item,
            candidacy: {
              ...item.candidacy,
              person: { ...item.candidacy.person, rosterOnly: true },
            },
          },
    );
    const vm = buildLanding(input({ highlights: { offices: [], strip } }));
    expect(vm.people).toEqual([]);
    expect(vm.pictures).toEqual([]);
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
      expect(vm.logInHref).toBe(expected);
      expect(vm.publicPage.signUpHref).toBe(expected);
    }
  });

  it('someone signed in has a way to their account', () => {
    expect(buildLanding(input()).accountHref).toBeNull();
    expect(buildLanding(input({ signedIn: true })).accountHref).toBe('/profile');
  });

  it('keeps the chrome of the page', () => {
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

  it('cover the states of the page', () => {
    const { landingSample } = fixtures;
    expect(landingSample.sample).toBe('ready');
    expect(landingSample.featured?.office.title).toBe('County Treasurer');
    expect(landingSample.soon).toHaveLength(3);
    expect(landingSample.people).toHaveLength(2);
    expect(landingSample.pictures).toHaveLength(4);
    expect(landingSample.logInHref).toBe('/sign-in');
    expect(fixtures.landingLoading.sample).toBe('loading');
    expect(fixtures.landingNoSample).toMatchObject({ sample: 'none', people: [], pictures: [] });
    expect(fixtures.landingThin.soon.length).toBeLessThan(3);
    expect(fixtures.landingSignedIn.accountHref).toBe('/profile');
    expect(fixtures.landingZipInvalid.zip.status).toBe('invalid');
    expect(fixtures.landingZipLooking.zip.status).toBe('looking');
    expect(fixtures.landingZipFailed.zip).toMatchObject({ status: 'failed', value: '00501' });
    expect(fixtures.landingNext.logInHref).toBe('/sign-in?next=%2Fexplore');
    expect(fixtures.landingFontsPending).not.toBe(landingSample);
    expect(fixtures.landingFontsPending).toEqual(landingSample);
  });
});
