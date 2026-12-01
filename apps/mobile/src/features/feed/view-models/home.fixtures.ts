import type { OfficeSummary } from '@citizenrun/shared';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import type { OfficeEntry, Paged } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import type { HomeOfficesData, HomeOfficesViewModel } from './home.types';

// SCR-home's states. Every office and place here is invented, in the state ZZ. The screens render
// them at 2026-11-15T17:00:00.000Z, so day counts stay fixed.

type Ready = Extract<HomeOfficesViewModel, { status: 'ready' }>;

function entry(office: OfficeSummary): OfficeEntry {
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      ...runStateFor(office, true),
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: noop,
      onToggleFollow: noop,
      onToggleBookmark: noop,
    },
  };
}

const TREASURER = fixtureOfficeSummary();

const COUNCIL = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000311',
  slug: 'zz-fixture-city-city-council-ward-3',
  title: 'City Council, Ward 3',
  officeTypeId: 'city-council',
  level: 'local',
  partisan: false,
  jurisdiction: {
    id: '01890000-0000-7000-8000-000000000312',
    name: 'Fixture City',
    kind: 'city',
    state: 'ZZ',
    website: 'https://example.test/fixture-city',
    timezone: 'America/New_York',
  },
  district: {
    id: '01890000-0000-7000-8000-000000000313',
    tileId: 2,
    name: 'Fixture City Ward 3',
    level: 'local',
    geometryQuality: 'exact',
  },
  headlineIssueId: 'rent-housing',
  issues: [
    { issueId: 'rent-housing', relevance: 3 },
    { issueId: 'schools', relevance: 1 },
  ],
});

const SCHOOL_BOARD = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000321',
  slug: 'zz-fixture-school-district-school-board-seat-4',
  title: 'School Board, Seat 4',
  officeTypeId: 'school-board',
  level: 'local',
  partisan: false,
  jurisdiction: {
    id: '01890000-0000-7000-8000-000000000322',
    name: 'Fixture School District',
    kind: 'school_district',
    state: 'ZZ',
    website: 'https://example.test/fixture-school-district',
    timezone: 'America/New_York',
  },
  district: {
    id: '01890000-0000-7000-8000-000000000323',
    tileId: 3,
    name: 'Fixture School District',
    level: 'local',
    geometryQuality: 'exact',
  },
  headlineIssueId: 'schools',
  issues: [{ issueId: 'schools', relevance: 3 }],
});

const THREE = [TREASURER, COUNCIL, SCHOOL_BOARD].map(entry);

function ready(data: {
  scope: HomeOfficesData['scope'];
  items: readonly OfficeEntry[];
  status?: Paged<OfficeEntry>['status'];
}): Ready {
  return {
    status: 'ready',
    data: {
      kind: 'offices',
      scope: data.scope,
      offices: {
        items: data.items,
        status: data.status ?? 'end',
        onEndReached: noop,
        onRetryMore: noop,
      },
      viewerIssueIds: ['property-taxes', 'schools'],
      setLocationHref: '/settings/location',
      onRefresh: noop,
    },
    refreshing: false,
    stale: false,
  };
}

export const homeOfficesLoading = { status: 'loading' } satisfies HomeOfficesViewModel;

export const homeOfficesMine = ready({
  scope: 'mine',
  items: THREE,
}) satisfies HomeOfficesViewModel;

export const homeOfficesNation = ready({
  scope: 'nation',
  items: THREE,
  status: 'ready',
}) satisfies HomeOfficesViewModel;

export const homeOfficesEmpty = ready({ scope: 'mine', items: [] }) satisfies HomeOfficesViewModel;

export const homeOfficesAllUnknown = ready({
  scope: 'mine',
  items: [
    entry(
      fixtureOfficeSummary({
        payAnnualCents: null,
        payAmountCents: null,
        payKind: null,
        hoursPerWeek: null,
        filingFeeCents: null,
        votesToWin: null,
        nextElection: null,
        filingDeadline: null,
        filingStatus: 'dates_not_known',
        fieldMeta: {},
      }),
    ),
  ],
}) satisfies HomeOfficesViewModel;

export const homeOfficesFollowing = ready({
  scope: 'mine',
  items: [
    entry({
      ...TREASURER,
      viewer: { ...TREASURER.viewer, following: true, bookmarked: true },
    }),
    ...THREE.slice(1),
  ],
}) satisfies HomeOfficesViewModel;

// A district placed from its county, not from its own lines.
export const homeOfficesApproximate = ready({
  scope: 'mine',
  items: [
    entry({
      ...COUNCIL,
      district: { ...COUNCIL.district, geometryQuality: 'county_approx' },
    }),
  ],
}) satisfies HomeOfficesViewModel;

export const homeOfficesLongTitle = ready({
  scope: 'mine',
  items: [
    entry(
      fixtureOfficeSummary({
        id: '01890000-0000-7000-8000-000000000331',
        slug: 'zz-fixture-soil-and-water-conservation-district-supervisor',
        title: 'Soil and Water Conservation District Supervisor',
        officeTypeId: 'soil-water-conservation-board',
        level: 'special',
        partisan: false,
        jurisdiction: {
          id: '01890000-0000-7000-8000-000000000332',
          name: 'Fixture Soil and Water Conservation District',
          kind: 'special_district',
          state: 'ZZ',
          website: null,
          timezone: 'America/New_York',
        },
        district: {
          id: '01890000-0000-7000-8000-000000000333',
          tileId: 4,
          name: 'Fixture Soil and Water Conservation District',
          level: 'special',
          geometryQuality: 'exact',
        },
        headlineIssueId: 'water-land',
        issues: [{ issueId: 'water-land', relevance: 3 }],
      }),
    ),
  ],
}) satisfies HomeOfficesViewModel;

export const homeOfficesLoadingMore = ready({
  scope: 'mine',
  items: THREE,
  status: 'loadingMore',
}) satisfies HomeOfficesViewModel;

export const homeOfficesMoreFailed = ready({
  scope: 'mine',
  items: THREE,
  status: 'moreFailed',
}) satisfies HomeOfficesViewModel;

export const homeOfficesError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies HomeOfficesViewModel;

export const homeOfficesOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies HomeOfficesViewModel;

export const homeOfficesStale = {
  ...homeOfficesMine,
  stale: true,
} satisfies HomeOfficesViewModel;
