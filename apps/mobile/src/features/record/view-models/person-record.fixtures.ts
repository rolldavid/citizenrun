import { noop } from '@/lib/view-models/__fixtures__/common';

import type { ShareMenuViewModel } from '../data/share';

import type { PersonRecordReadyData, PersonRecordViewModel } from './person-record.types';
import { publicPageVisitor } from './public-page-states';
import { DANA, SENATE_SEAT } from './record-fixture-builders';
import { recordDirected } from './record-section.fixtures';
import type { RecordSectionData } from './record-section.types';
import { reportLoggedOut } from './report-flow-states';
import type { SectionState } from './shared.types';

// SCR-c-slug-record's states: Dana Fixture, a senator of the invented state ZZ.

function readySection(): Extract<SectionState<RecordSectionData>, { status: 'ready' }> {
  if (recordDirected === null || recordDirected.status !== 'ready') {
    throw new RangeError('recordDirected is a ready section');
  }
  return recordDirected;
}

const SECTION = readySection();

const SHARE_MENU_CLOSED: ShareMenuViewModel = {
  open: false,
  items: [],
  notice: null,
  onSelect: noop,
  onClose: noop,
};

const READY_DATA: PersonRecordReadyData = {
  person: {
    id: DANA.id,
    name: DANA.name,
    slug: DANA.slug,
    photo: null,
    line: SENATE_SEAT.office.title,
    href: `/c/${DANA.slug}`,
  },
  section: SECTION,
  share: noop,
  shareMenu: SHARE_MENU_CLOSED,
  publicPage: null,
  onRefresh: noop,
};

function ready(data: PersonRecordReadyData, stale = false): PersonRecordViewModel {
  return { status: 'ready', data, refreshing: false, stale };
}

export const personRecordLoading: PersonRecordViewModel = { status: 'loading' };

export const personRecordReady: PersonRecordViewModel = ready(READY_DATA);

// The web with no session: the public footer, the topics in the fixed issue order, and "Report a
// problem" is the correction form's link.
export const personRecordLoggedOut: PersonRecordViewModel = ready({
  ...READY_DATA,
  section: { ...SECTION, data: { ...SECTION.data, report: reportLoggedOut } },
  publicPage: publicPageVisitor,
});

export const personRecordNotFound: PersonRecordViewModel = { status: 'notFound' };

export const personRecordError: PersonRecordViewModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const personRecordOffline: PersonRecordViewModel = { status: 'offline', onRetry: noop };

export const personRecordStale: PersonRecordViewModel = ready(
  { ...READY_DATA, section: { ...SECTION, stale: true } },
  true,
);
