import { ApiError } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fundingReady } from './funding-section.fixtures';
import { SHARE_MENU_CLOSED } from './money-fixture-builders';
import {
  answeredNotFound,
  buildPersonFunding,
  fundingShownFor,
  personFundingPerson,
  personLineOf,
} from './person-funding.build';

// The record feature's index, which this reads through, also exports its screens.
// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`, which loads the phone's
// React Native; the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 does the same; its module build is the one that runs on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides; nothing here
// draws an asset.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const noop = (): void => undefined;

const PARTY: PersonDetail['partyLabel'] = {
  kind: 'party',
  key: 'democratic',
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

const TREASURER: PersonDetail['seats'][number] = {
  office: {
    id: '01890000-0000-7000-8000-000000000101',
    slug: 'county-treasurer-wren',
    title: 'County Treasurer',
    state: 'ZZ',
    jurisdictionName: 'Fixture Wren County',
    retiredAt: null,
  },
  jurisdictionKind: 'county',
  seatLabel: null,
  since: '2019-01-01',
  until: null,
  termEnd: null,
  timezone: 'America/New_York',
  termEndedOn: null,
  governmentEndedOn: null,
  fieldMeta: {},
  nameProof: null,
  roles: [],
  current: true,
  partyLabel: PARTY,
};

/** An invented officeholder with Funding on. */
const CAROL: PersonDetail = {
  id: '01890000-0000-7000-8000-000000000111',
  slug: 'carol-wynn',
  name: 'Carol Wynn',
  party: 'democratic',
  partyLabel: PARTY,
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  nameAsFiled: null,
  photoLicense: null,
  photoSourceUrl: null,
  profilePhoto: null,
  photoSource: null,
  origin: 'bundle',
  website: null,
  donateUrl: null,
  volunteerUrl: null,
  pendingLinks: null,
  fieldMeta: {},
  seats: [TREASURER, { ...TREASURER, current: false, until: '2018-12-31' }],
  candidacies: [],
  campaignLinks: [],
  facts: [],
  claimedBy: null,
  followerCount: 0,
  tools: { claims: false, links: false, help: false },
  help: null,
  funding: { cycle: 2026 },
  record: null,
  positions: null,
  trackRecord: {
    votes: { status: 'not_known', bodies: [] },
    funding: { status: 'not_known', period: null },
  },
  viewer: {
    following: false,
    isOwner: false,
    claimStatus: null,
    photoPending: false,
    pendingClaim: null,
  },
};
const NOW = new Date('2026-08-01T12:00:00.000Z');
const BIND = { share: noop, shareMenu: SHARE_MENU_CLOSED, publicPage: null, onRefresh: noop };

function ready(person: PersonDetail) {
  return { status: 'ready' as const, data: person, refreshing: false, stale: false };
}

describe('buildPersonFunding', () => {
  it('is ready with the person row and the section', () => {
    const vm = buildPersonFunding({
      person: ready(CAROL),
      section: fundingReady,
      now: NOW,
      bind: BIND,
    });
    expect(vm.status).toBe('ready');
    if (vm.status !== 'ready') return;
    expect(vm.data.section).toBe(fundingReady);
    expect(vm.data.person).toEqual({
      id: CAROL.id,
      name: 'Carol Wynn',
      slug: 'carol-wynn',
      photo: null,
      line: 'County Treasurer',
      termEnded: false,
      href: '/c/carol-wynn',
    });
  });

  it('is notFound with Funding switched off', () => {
    const off = { ...CAROL, funding: null };
    expect(fundingShownFor(off)).toBe(false);
    expect(
      buildPersonFunding({ person: ready(off), section: fundingReady, now: NOW, bind: BIND }),
    ).toEqual({
      status: 'notFound',
    });
  });

  it('is notFound for a roster-only person', () => {
    const roster = { ...CAROL, rosterOnly: true };
    expect(fundingShownFor(roster)).toBe(false);
    expect(
      buildPersonFunding({ person: ready(roster), section: fundingReady, now: NOW, bind: BIND }),
    ).toEqual({ status: 'notFound' });
  });

  it('is notFound when the section answered 404', () => {
    expect(
      buildPersonFunding({ person: ready(CAROL), section: null, now: NOW, bind: BIND }),
    ).toEqual({
      status: 'notFound',
    });
  });

  it('reads a 404 as not found, and nothing else', () => {
    expect(answeredNotFound(new ApiError('not_found'))).toBe(true);
    expect(answeredNotFound(new ApiError('internal'))).toBe(false);
    expect(answeredNotFound(new TypeError('network'))).toBe(false);
    expect(
      buildPersonFunding({ person: { status: 'notFound' }, section: null, now: NOW, bind: BIND }),
    ).toEqual({ status: 'notFound' });
  });

  it('passes the person query state on', () => {
    expect(
      buildPersonFunding({ person: { status: 'loading' }, section: null, now: NOW, bind: BIND }),
    ).toEqual({ status: 'loading' });
    const stale = buildPersonFunding({
      person: { ...ready(CAROL), stale: true, refreshing: true },
      section: fundingReady,
      now: NOW,
      bind: BIND,
    });
    expect(stale).toMatchObject({ status: 'ready', stale: true, refreshing: true });
  });
});

describe('the person row', () => {
  const AFTER = new Date('2027-02-01T12:00:00.000Z');
  const candidacy = (
    title: string,
    over: Partial<PersonDetail['candidacies'][number]> = {},
  ): PersonDetail['candidacies'][number] => {
    const seat = CAROL.seats[0];
    if (seat === undefined) throw new Error('the fixture has a seat');
    return {
      id: '01890000-0000-7000-8000-0000000000e1',
      person: CAROL,
      office: { ...seat.office, title },
      electionId: '01890000-0000-7000-8000-0000000000e2',
      electionDate: '2026-11-03',
      electionKind: 'general',
      electionParty: null,
      party: null,
      partyLabel: CAROL.partyLabel,
      status: 'filed',
      statusHistory: [],
      filedOn: null,
      sourceUrl: null,
      campaignLinks: [],
      resultOnFile: false,
      ...over,
    };
  };

  it('the line is the office the person page names: the race now, else the seat, else the last race', () => {
    const later = candidacy('Fixture Governor', {
      status: 'committee_registered',
      electionDate: '2030-11-05',
    });
    const both = { ...CAROL, candidacies: [later, candidacy('Fixture Mayor')] };
    expect(personLineOf(both, NOW)).toBe('Fixture Mayor');
    expect(personLineOf(both, AFTER)).toBe('County Treasurer');
    expect(personLineOf({ ...both, seats: [] }, AFTER)).toBe('Fixture Governor');
    expect(personLineOf(CAROL, NOW)).toBe('County Treasurer');
    const pastOnly = CAROL.seats.map((seat) => ({ ...seat, current: false }));
    expect(personLineOf({ ...CAROL, seats: pastOnly }, NOW)).toBeNull();
  });

  it('the mark stands only beside the office of a seat whose term ended (D-1111)', () => {
    const seats = CAROL.seats.map((seat) => ({ ...seat, termEndedOn: '2027-01-04' }));
    expect(personFundingPerson(CAROL, NOW).termEnded).toBe(false);
    expect(personFundingPerson({ ...CAROL, seats }, NOW).termEnded).toBe(true);
    const running = { ...CAROL, seats, candidacies: [candidacy('Fixture Mayor')] };
    expect(personFundingPerson(running, NOW).termEnded).toBe(false);
    // After that race the line is the seat's again.
    expect(personFundingPerson(running, AFTER).termEnded).toBe(true);
  });

  it('the photo passes through', () => {
    const photo = {
      kind: 'image' as const,
      key: 'fixture/photo',
      url: 'https://media.example/fixture.jpg',
      width: 160,
      height: 160,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    };
    expect(personFundingPerson({ ...CAROL, photo }, NOW).photo).toBe(photo);
    expect(personFundingPerson(CAROL, NOW).photo).toBeNull();
  });
});
