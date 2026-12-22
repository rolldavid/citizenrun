import type { ExecutiveActionRow } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import type { Paged } from '@/lib/view-models/common.types';

import { GOVERNOR, executiveRow } from './depth-fixture-builders';
import type { RecordActionsReadyData, RecordActionsViewModel } from './record-actions.types';
import { TOPIC_A } from './record-fixture-builders';
import { reportIdleSignedIn } from './report-flow-states';

// SCR-c-slug-record-actions' states: the executive actions of Morgan Fixture, the invented governor
// of ZZ, newest first as E-REC-12 sends them.

const ROWS: readonly ExecutiveActionRow[] = [
  executiveRow({
    kind: 'bill_signed',
    n: 141,
    date: '2026-05-12',
    title: 'An act concerning fixture program 141',
  }),
  executiveRow({
    kind: 'bill_vetoed',
    n: 139,
    date: '2026-05-08',
    title: 'An act concerning fixture program 139',
  }),
  executiveRow({
    kind: 'bill_line_item_veto',
    n: 130,
    date: '2026-04-28',
    title: 'An act making fixture appropriations for the next two years',
  }),
  executiveRow({
    kind: 'executive_order',
    n: 7,
    date: '2026-03-02',
    title: 'Fixture order on the state water plan',
  }),
  executiveRow({
    kind: 'bill_became_law_unsigned',
    n: 118,
    date: '2026-02-20',
    title: 'An act concerning fixture program 118',
  }),
  executiveRow({
    kind: 'tie_breaking_vote',
    n: 2,
    date: '2026-01-29',
    title: 'Cast the deciding vote on the fixture budget motion',
  }),
];

function paged(
  items: readonly ExecutiveActionRow[],
  status: Paged<ExecutiveActionRow>['status'],
): Paged<ExecutiveActionRow> {
  return { items, status, onEndReached: noop, onRetryMore: noop };
}

const READY: RecordActionsReadyData = {
  person: {
    name: GOVERNOR.name,
    slug: GOVERNOR.slug,
    href: `/c/${GOVERNOR.slug}`,
    recordHref: `/c/${GOVERNOR.slug}/record`,
  },
  items: paged(ROWS, 'ready'),
  issueId: null,
  report: reportIdleSignedIn,
  onOpenLink: noop,
};

function ready(over: Partial<RecordActionsReadyData> = {}): RecordActionsViewModel {
  return { status: 'ready', data: { ...READY, ...over }, refreshing: false, stale: false };
}

export const recordActionsLoading: RecordActionsViewModel = { status: 'loading' };

// The first page, with more to come.
export const recordActionsReady: RecordActionsViewModel = ready();

// A person whose record shows and who has no executive action listed.
export const recordActionsEmpty: RecordActionsViewModel = ready({ items: paged([], 'end') });

export const recordActionsError: RecordActionsViewModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const recordActionsOffline: RecordActionsViewModel = { status: 'offline', onRetry: noop };

export const recordActionsNotFound: RecordActionsViewModel = { status: 'notFound' };

// Opened with an issue named: the endpoint takes no issue filter, so the list is the whole list.
export const recordActionsByIssue: RecordActionsViewModel = ready({
  issueId: TOPIC_A.issueId,
  items: paged(ROWS, 'end'),
});
