import type { CorrectionItem } from '@citizenrun/shared/api';
import { line } from '@citizenrun/shared/record';

import { publicPageVisitor } from '@/features/record/fixtures';
import { noop } from '@/lib/view-models/__fixtures__/common';
import type { Href, Paged } from '@/lib/view-models/common.types';

import type { CorrectionsViewModel } from './corrections.types';

type Ready = Extract<CorrectionsViewModel, { status: 'ready' }>;
type Entry = { item: CorrectionItem; href: Href };

function committee(id: string, name: string): CorrectionItem['subject'] {
  return { kind: 'committee', key: `fec:${id}`, name, href: `/committees/${id}` };
}

function labelChanged(
  date: string,
  reason: string,
  oldForm: string,
  newForm: string,
): CorrectionItem['line'] {
  return line('record.label_changed', {
    date,
    reason,
    oldForm,
    oldTopic: null,
    oldRubricPhrase: null,
    oldName: null,
    newForm,
    newTopic: null,
    newRubricPhrase: null,
    newName: null,
  });
}

// Newest first, the two kinds interleaved by date.
const ITEMS: readonly CorrectionItem[] = [
  {
    id: '01890000-0000-7000-8000-0000000000c1',
    kind: 'label_change',
    date: '2026-11-18',
    targetType: 'entity_platform',
    subject: committee('C00000001', 'Fixture Committee A PAC'),
    line: labelChanged('2026-11-18', 'dispute_upheld', 'platform', 'notPlatform'),
  },
  {
    id: '01890000-0000-7000-8000-0000000000c2',
    kind: 'correction',
    date: '2026-11-12',
    targetType: 'money_row',
    subject: committee('C00000002', 'Fixture Committee B Fund'),
    line: line('record.correction_in_force', { date: '2026-11-12' }),
  },
  {
    id: '01890000-0000-7000-8000-0000000000c3',
    kind: 'label_change',
    date: '2026-11-04',
    targetType: 'entity_link',
    subject: committee('C00000003', 'Fixture Committee C Action Fund'),
    line: labelChanged('2026-11-04', 'source_correction', 'shown', 'hidden'),
  },
  {
    id: '01890000-0000-7000-8000-0000000000c4',
    kind: 'correction',
    date: '2026-10-28',
    targetType: 'entity_link',
    subject: committee('C00000004', 'Fixture Committee D Leadership PAC'),
    line: line('record.correction_in_force', { date: '2026-10-28' }),
  },
];

// Measure label changes and record corrections beside the committee entries.

const MEASURE: CorrectionItem['subject'] = {
  kind: 'measure',
  key: 'congress:120:hr:9901',
  name: 'H.R. 9901',
  href: '/measures/us-2027-hr-9901-0a1b2c3d',
};

const MEASURE_LABEL_CHANGE: CorrectionItem = {
  id: '01890000-0000-7000-8000-0000000000e1',
  kind: 'label_change',
  date: '2027-03-14',
  targetType: 'measure_label',
  subject: MEASURE,
  line: line('record.label_changed', {
    date: '2027-03-14',
    reason: 'rubric_edit',
    oldForm: 'tagged',
    oldTopic: 'Fixture Topic A',
    oldRubricPhrase: null,
    oldName: null,
    newForm: 'directed',
    newTopic: 'Fixture Topic A',
    newRubricPhrase: 'expand fixture program A',
    newName: null,
  }),
};

const MEASURE_CORRECTION: CorrectionItem = {
  id: '01890000-0000-7000-8000-0000000000e3',
  kind: 'correction',
  date: '2027-03-10',
  targetType: 'measure_label',
  subject: MEASURE,
  line: line('record.correction_in_force', { date: '2027-03-10' }),
};

// Newest first, as the server sends them.
const RECORD_ITEMS: readonly CorrectionItem[] = [
  MEASURE_LABEL_CHANGE,
  {
    id: '01890000-0000-7000-8000-0000000000e2',
    kind: 'label_change',
    date: '2027-03-12',
    targetType: 'entity_platform',
    subject: committee('C99999901', 'Fixture Committee A PAC'),
    line: labelChanged('2027-03-12', 'dispute_upheld', 'platform', 'notPlatform'),
  },
  MEASURE_CORRECTION,
  {
    id: '01890000-0000-7000-8000-0000000000e4',
    kind: 'label_change',
    date: '2027-03-08',
    targetType: 'entity_topic_link',
    subject: committee('C99999902', 'Fixture Committee B Fund'),
    line: line('record.label_changed', {
      date: '2027-03-08',
      reason: 'dispute_upheld',
      oldForm: 'listed',
      oldTopic: 'Fixture Topic A',
      oldRubricPhrase: null,
      oldName: null,
      newForm: 'notListed',
      newTopic: 'Fixture Topic A',
      newRubricPhrase: null,
      newName: null,
    }),
  },
  {
    id: '01890000-0000-7000-8000-0000000000e5',
    kind: 'correction',
    date: '2027-03-05',
    targetType: 'money_row',
    subject: committee('C99999903', 'Fixture Committee C Action Fund'),
    line: line('record.correction_in_force', { date: '2027-03-05' }),
  },
  {
    id: '01890000-0000-7000-8000-0000000000e6',
    kind: 'label_change',
    date: '2027-03-02',
    targetType: 'entity_link',
    subject: committee('C99999904', 'Fixture Committee D Council'),
    line: labelChanged('2027-03-02', 'source_correction', 'shown', 'hidden'),
  },
];

// funding_on off: the measure entries alone.
const MEASURE_ITEMS: readonly CorrectionItem[] = [
  MEASURE_LABEL_CHANGE,
  MEASURE_CORRECTION,
  {
    id: '01890000-0000-7000-8000-0000000000e7',
    kind: 'label_change',
    date: '2027-03-03',
    targetType: 'measure_label',
    subject: MEASURE,
    line: line('record.label_changed', {
      date: '2027-03-03',
      reason: 'new_text_version',
      oldForm: 'none',
      oldTopic: null,
      oldRubricPhrase: null,
      oldName: null,
      newForm: 'tagged',
      newTopic: 'Fixture Topic A',
      newRubricPhrase: null,
      newName: null,
    }),
  },
];

function paged(items: readonly CorrectionItem[], status: Paged<Entry>['status']): Paged<Entry> {
  return {
    items: items.map((item) => ({ item, href: item.subject.href })),
    status,
    onEndReached: noop,
    onRetryMore: noop,
  };
}

function readyWith(items: Paged<Entry>, data: Partial<Ready['data']> = {}, stale = false): Ready {
  return {
    status: 'ready',
    data: {
      items,
      howHref: '/how-we-count#corrections',
      supportHref: 'https://example.test/support',
      publicPage: null,
      onRefresh: noop,
      ...data,
    },
    refreshing: false,
    stale,
  };
}

export const correctionsLoading = { status: 'loading' } satisfies CorrectionsViewModel;

export const correctionsList = readyWith(paged(ITEMS, 'end'));

export const correctionsEmpty = readyWith(paged([], 'end'));

export const correctionsMoreFailed = readyWith(paged(ITEMS, 'moreFailed'));

export const correctionsNotFound = { status: 'notFound' } satisfies CorrectionsViewModel;

export const correctionsLoggedOut = readyWith(paged(ITEMS, 'end'), {
  publicPage: publicPageVisitor,
});

export const correctionsError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies CorrectionsViewModel;

export const correctionsOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies CorrectionsViewModel;

export const correctionsStale = readyWith(paged(ITEMS, 'end'), {}, true);

export const correctionsRecord = readyWith(paged(RECORD_ITEMS, 'end'));

export const correctionsRecordOnly = readyWith(paged(MEASURE_ITEMS, 'end'));
