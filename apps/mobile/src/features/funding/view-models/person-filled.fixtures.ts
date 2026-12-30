import type { PersonDetail } from '@citizenrun/shared';

import { personFixtures } from '@/features/profile/fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile';
import { recordSectionFixtures } from '@/features/record/fixtures';
import { personDepthOf } from '@/lib/view-models/depth';
import type { SeatOfficeFacts } from '@/lib/view-models/depth';
import { TRACK_KNOWN } from '@/lib/view-models/__fixtures__/track-record';

import { fundingCampaignTotals } from './funding-section.fixtures';

// A page with everything on file: an office held, votes, a campaign's money, filings, an earlier
// office and the map. It holds the other fixtures' values under names and words that read like a
// page's own, so that a picture of it shows the page. Every person, group and act is invented.

const { personSeatMap } = personFixtures;

const PERSON_NAME = 'Marisol Vandermeer';
const SLUG = 'marisol-vandermeer';

/** The invented groups in the place of the numbered ones, by the letter or word each has. */
const GROUPS: Readonly<Record<string, string>> = {
  A: 'Meadowlark Growers PAC',
  B: 'Open Rivers Fund',
  C: 'Neighbors for Wren Action Fund',
  D: 'Copperfield Leadership PAC',
  E: 'Vandermeer Victory Fund',
  G: 'Prairie Nurses United PAC',
  M: 'Wren Builders Council PAC',
  H: 'Teachers of the Valley PAC',
  Q: 'Lakeshore Credit Unions PAC',
  J: 'Harbor Engineers PAC',
  N: 'Independent Grocers PAC',
  K: 'River Pilots PAC',
  R: 'Rural Broadband PAC',
  P: 'Orchard Owners PAC',
  L: 'Letter Carriers of Wren PAC',
};

const WORDS: readonly (readonly [RegExp, string | ((all: string, letter: string) => string)])[] = [
  [
    /Fixture Committee ([A-Z]) (?:Leadership PAC|Victory Fund|Action Fund|PAC|Fund)/gu,
    (_all, letter) => GROUPS[letter] ?? 'Quiet Harbor PAC',
  ],
  [/Fixture for Congress/gu, 'Vandermeer for Congress'],
  [/Fixture Members Association/gu, 'Wren Members Association'],
  [/Dana Fixture/gu, PERSON_NAME],
  [/dana-fixture/gu, SLUG],
  [/Fixture Senate/gu, 'U.S. House'],
  [/Fixture House of Representatives/gu, 'Wren House'],
  [/Fixture House/gu, 'Wren House'],
  [/expand fixture program A/gu, 'expand rent assistance'],
  [/end fixture program A/gu, 'end rent assistance'],
  [/fixture program A/gu, 'rent assistance'],
  [/Fixture topic A/gu, 'Housing costs'],
  [/expand fixture program B/gu, 'expand rural clinics'],
  [/end fixture program B/gu, 'end aid for rural clinics'],
  [/fixture program B/gu, 'rural clinics'],
  [/Fixture topic B/gu, 'Health care'],
  [/fixture program (\d+)/gu, (_all, n) => `water plan ${n}`],
  [/Fixture County/gu, 'Wren County'],
  [/Fixture /gu, 'Wren '],
  [/fixture /gu, 'state '],
];

/** The value with every numbered word in it replaced; functions and numbers stay as they are. */
function named<T>(value: T): T {
  if (typeof value === 'string') {
    return WORDS.reduce<string>(
      (text, [from, to]) =>
        typeof to === 'string' ? text.replaceAll(from, to) : text.replaceAll(from, to),
      value,
    ) as T;
  }
  if (Array.isArray(value)) {
    return value.map((each: unknown) => named(each)) as T;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, each]) => [key, named(each as unknown)]),
    ) as T;
  }
  return value;
}

/** What the seat's own office says: when the seat is next voted on. */
const SEAT_OFFICE: SeatOfficeFacts = {
  partisan: true,
  nextElection: {
    id: '01890000-0000-7000-8000-000000000104',
    electionDate: '2028-11-07',
    kind: 'general',
    party: null,
  },
  nextElectionDetail: null,
};

function filled(): PersonViewModel {
  if (personSeatMap.status !== 'ready') {
    throw new RangeError('personSeatMap is a ready state');
  }
  const base = personSeatMap.data;
  const seatOffice = {
    title: 'U.S. Representative, District 6',
    slug: 'us-house-zz-06',
    state: 'ZZ',
    jurisdictionName: 'State of Wren',
  };
  const earlier = {
    title: 'State Representative, District 21',
    slug: 'state-house-zz-21',
    state: 'ZZ',
    jurisdictionName: 'State of Wren',
  };
  const seats = base.person.seats.map((seat) => ({
    ...seat,
    jurisdictionKind: 'state' as const,
    office: { ...seat.office, ...(seat.current ? seatOffice : earlier) },
    ...(seat.current ? { termEnd: '2027-01-03' } : {}),
  }));
  const races =
    personFixtures.personUnclaimed.status === 'ready'
      ? personFixtures.personUnclaimed.data.person.candidacies.slice(0, 1)
      : [];
  const person: PersonDetail = {
    ...base.person,
    name: PERSON_NAME,
    slug: SLUG,
    website: 'https://vandermeer.example',
    seats,
    candidacies: races.map((each) => ({
      ...each,
      office: { ...each.office, ...seatOffice },
      electionDate: '2026-11-03',
      filedOn: '2026-03-12',
      status: 'won' as const,
      statusHistory: [
        { status: 'filed' as const, on: '2026-03-12', dayKnown: true, sourceUrl: null },
        { status: 'won' as const, on: '2026-11-03', dayKnown: true, sourceUrl: null },
      ],
    })),
    trackRecord: named(TRACK_KNOWN),
    record: { coverage: 'covered', countedVotes: 40, topicsWithCounts: 2 },
    funding: { cycle: 2026 },
  };
  const map = base.where?.status === 'ready' ? base.where.map : null;
  const where: PersonReadyData['where'] =
    map === null
      ? null
      : {
          status: 'ready',
          officeTitle: seatOffice.title,
          map: {
            ...map,
            district: {
              ...map.district,
              level: 'federal' as const,
              name: 'Congressional District 6',
            },
          },
        };
  return {
    ...personSeatMap,
    data: {
      ...base,
      person,
      depth: personDepthOf(person, SEAT_OFFICE),
      onToggleFollow: () => undefined,
      where,
      seats: seats.map((seat) => ({ seat, officeHref: `/office/${seat.office.slug}` as const })),
      record: {
        href: `/c/${SLUG}/record`,
        section: { model: named(recordSectionFixtures.recordVotesBoth) },
      },
      funding: { href: `/c/${SLUG}/funding`, section: { model: named(fundingCampaignTotals) } },
    },
  };
}

export const personFilled: PersonViewModel = filled();
