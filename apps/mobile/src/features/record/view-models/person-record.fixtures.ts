import { noop } from '@/lib/view-models/__fixtures__/common';

import type { ShareMenuViewModel } from '../data/share';

import { GOVERNOR, GOVERNOR_OFFICE, SHERIFF, SHERIFF_OFFICE } from './depth-fixture-builders';
import type { FixturePerson } from './record-fixture-builders';
import type { PersonRecordReadyData, PersonRecordViewModel } from './person-record.types';
import { publicPageVisitor } from './public-page-states';
import { DANA, LEE, SENATE_SEAT } from './record-fixture-builders';
import * as section from './record-section.fixtures';
import type { RecordSectionData, RecordSectionModel } from './record-section.types';
import { reportLoggedOut } from './report-flow-states';
import type { SectionState } from './shared.types';

// SCR-c-slug-record's states: Dana Fixture, a senator of the invented state ZZ.

function readySection(): Extract<SectionState<RecordSectionData>, { status: 'ready' }> {
  if (section.recordDirected === null || section.recordDirected.status !== 'ready') {
    throw new RangeError('section.recordDirected is a ready section');
  }
  return section.recordDirected;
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
    termEnded: false,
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

/** The person's term ended with no successor on file: the mark stands under the office. */
export const personRecordTermEnded: PersonRecordViewModel = ready({
  ...READY_DATA,
  person: { ...READY_DATA.person, termEnded: true },
});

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

const LEE_ROW: PersonRecordReadyData['person'] = {
  id: LEE.id,
  name: LEE.name,
  slug: LEE.slug,
  href: `/c/${LEE.slug}`,
  photo: null,
  line: null,
  termEnded: false,
};

export const recordDocumentsOnly = ready({
  ...READY_DATA,
  person: LEE_ROW,
  section: section.recordDocumentsOnly,
});
export const recordNoRecordedVotes = ready({
  ...READY_DATA,
  person: LEE_ROW,
  section: section.recordNoRecordedVotes,
});
export const recordPriorOffice = ready({ ...READY_DATA, section: section.recordPriorOffice });

/** The person row of an invented officeholder whose office is the given one. */
function rowOf(person: FixturePerson, office: { title: string }): PersonRecordReadyData['person'] {
  return {
    id: person.id,
    name: person.name,
    slug: person.slug,
    href: `/c/${person.slug}`,
    photo: null,
    line: office.title,
    termEnded: false,
  };
}

/** The page around one of the section's states; the senator's row unless another is given. */
function onPage(
  model: RecordSectionModel,
  person: PersonRecordReadyData['person'] = READY_DATA.person,
): PersonRecordViewModel {
  if (model === null) {
    throw new RangeError('a depth fixture is a shown section');
  }
  return ready({ ...READY_DATA, person, section: model });
}

export const recordAttendance = onPage(section.recordAttendance);
export const recordCommittees = onPage(section.recordCommittees);
export const recordExecutiveGovernor = onPage(
  section.recordExecutiveGovernor,
  rowOf(GOVERNOR, GOVERNOR_OFFICE),
);
export const recordExecutive287g = onPage(
  section.recordExecutive287g,
  rowOf(SHERIFF, SHERIFF_OFFICE),
);
export const recordDocuments = onPage(section.recordDocuments);
export const recordDocumentHeld = onPage(section.recordDocumentHeld);
export const recordLensMine = onPage(section.recordLensMine);
export const recordLensAll = onPage(section.recordLensAll);
export const recordLensNoIssues = onPage(section.recordLensNoIssues);
export const recordDepthTextScale = onPage(section.recordDepthTextScale);
export const recordVotesBoth = onPage(section.recordVotesBoth);
export const recordVotesNoTopic = onPage(section.recordVotesNoTopic, LEE_ROW);
