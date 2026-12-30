import type { CampaignItem, CampaignOffice, CampaignPerson } from '@citizenrun/shared';

import { campaignRows } from './campaigns.build';
import type { CampaignsReady, CampaignsViewModel } from './campaigns.types';

// Makers of made-up follows of made-up places, for the fixtures and the tests.

export function noop(): void {
  return undefined;
}
const FOLLOWED_AT = '2027-01-10T12:00:00.000Z';

function idOf(n: number): string {
  return `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`;
}

export function fixtureCampaignOffice(
  n: number,
  overrides: Partial<CampaignOffice> = {},
): CampaignItem {
  return {
    kind: 'office',
    followedAt: FOLLOWED_AT,
    office: {
      id: idOf(n),
      slug: `fixture-office-${String(n)}`,
      title: 'School Board, District 3',
      officeTypeId: 'school-board',
      level: 'local',
      state: 'ZZ',
      placeName: 'Cedar Bend',
      districtName: null,
      seats: 1,
      seatsKnown: true,
      holder: { name: 'Lee Park' },
      holders: null,
      vacant: false,
      ended: false,
      ...overrides,
    },
  };
}

export function fixtureCampaignPerson(
  n: number,
  overrides: Partial<CampaignPerson> = {},
): CampaignItem {
  return {
    kind: 'person',
    followedAt: FOLLOWED_AT,
    person: {
      id: idOf(n),
      slug: `fixture-person-${String(n)}`,
      name: 'Lee Park',
      photo: null,
      status: 'holds',
      office: officeRef('School Board, District 3'),
      also: null,
      ...overrides,
    },
  };
}

export function officeRef(title: string, placeName = 'Cedar Bend') {
  return { slug: 'fixture-office', title, placeName, state: 'ZZ' };
}

/** Two offices and two people. */
export function fixtureFollows(): readonly CampaignItem[] {
  return [
    fixtureCampaignOffice(1),
    fixtureCampaignPerson(2),
    fixtureCampaignPerson(3, { name: 'Ari Lane', status: 'runs' }),
    fixtureCampaignOffice(4, {
      title: 'City Council, Ward 2',
      officeTypeId: 'city-council',
      placeName: 'Northfield',
      holder: { name: 'Sam Ellis' },
    }),
  ];
}

export function fixtureCampaignsReady(
  items: readonly CampaignItem[] = fixtureFollows(),
  overrides: Partial<CampaignsReady> = {},
): CampaignsReady {
  const page = { items: [...items], nextCursor: null, hasFollows: true, unavailable: 0 };
  return {
    rows: campaignRows([page], null),
    none: null,
    list: { status: 'end', onEndReached: noop, onRetryMore: noop },
    unavailable: null,
    ...overrides,
  };
}

export function fixtureCampaigns(overrides: Partial<CampaignsViewModel> = {}): CampaignsViewModel {
  return {
    search: { text: '', busy: false, onText: noop, onClear: noop },
    filter: { value: 'all', onChange: noop },
    order: { value: 'recent', onChange: noop },
    onReset: noop,
    onDiscuss: noop,
    onRefresh: noop,
    exploreHref: '/explore?view=map',
    onExplore: noop,
    answer: { status: 'ready', data: fixtureCampaignsReady(), refreshing: false, stale: false },
    ...overrides,
  };
}
