import { publicPageVisitor, reportFlowStates } from '@/features/record/fixtures';
import type { SectionState } from '@/features/record';
import { noop } from '@/lib/view-models/__fixtures__/common';

import type { FundingSectionData } from './funding-section.types';
import { fundingReady, fundingTopicRows } from './funding-section.fixtures';
import { FIXTURE_PERSON, SHARE_MENU_CLOSED } from './money-fixture-builders';
import type { PersonFundingReadyData, PersonFundingViewModel } from './person-funding.types';

// SCR-c-slug-funding's states: Dana Fixture, a House member of the invented state ZZ.

function readySection(): Extract<SectionState<FundingSectionData>, { status: 'ready' }> {
  if (fundingReady === null || fundingReady.status !== 'ready') {
    throw new RangeError('fundingReady is a ready section');
  }
  return fundingReady;
}

const SECTION = readySection();

function topicRowsSection(): Extract<SectionState<FundingSectionData>, { status: 'ready' }> {
  if (fundingTopicRows === null || fundingTopicRows.status !== 'ready') {
    throw new RangeError('fundingTopicRows is a ready section');
  }
  return fundingTopicRows;
}

const READY_DATA: PersonFundingReadyData = {
  person: {
    id: FIXTURE_PERSON.id,
    name: FIXTURE_PERSON.name,
    slug: FIXTURE_PERSON.slug,
    photo: null,
    line: 'U.S. Representative',
    href: `/c/${FIXTURE_PERSON.slug}`,
  },
  section: SECTION,
  share: noop,
  shareMenu: SHARE_MENU_CLOSED,
  publicPage: null,
  onRefresh: noop,
};

function ready(data: PersonFundingReadyData, stale = false): PersonFundingViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

const FIRST_ROW_KEY = SECTION.data.money.periods[0]?.groups[0]?.rows[0]?.key ?? null;
if (FIRST_ROW_KEY === null) {
  throw new RangeError('fundingReady has a campaign row');
}

export const personFundingLoading: PersonFundingViewModel = { status: 'loading' };

export const personFundingReady: PersonFundingViewModel = ready(READY_DATA);

// Opened from a shared receipt: the row's detail opens.
export const personFundingRowLink: PersonFundingViewModel = ready({
  ...READY_DATA,
  section: { ...SECTION, data: { ...SECTION.data, focus: { param: 'row', value: FIRST_ROW_KEY } } },
});

// The web with no session: the public footer, and "Report a problem" is the correction form's link.
export const personFundingLoggedOut: PersonFundingViewModel = ready({
  ...READY_DATA,
  section: { ...SECTION, data: { ...SECTION.data, report: reportFlowStates.reportLoggedOut } },
  publicPage: publicPageVisitor,
});

// Opened from a topic line: the named committees' rows, focus on the first of them.
export const personFundingFromTopic: PersonFundingViewModel = ready({
  ...READY_DATA,
  section: topicRowsSection(),
});

export const personFundingNotFound: PersonFundingViewModel = { status: 'notFound' };

export const personFundingError: PersonFundingViewModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const personFundingOffline: PersonFundingViewModel = { status: 'offline', onRetry: noop };

export const personFundingStale: PersonFundingViewModel = ready(
  { ...READY_DATA, section: { ...SECTION, stale: true } },
  true,
);
