import type { MeasureDetail } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { ShareMenuViewModel } from '../data/share';

import type { MeasureReadyData, MeasureViewModel } from './measure.types';
import { publicPageVisitor } from './public-page-states';
import { TOPIC_A, TOPIC_B, line, measureSlugOf } from './record-fixture-builders';
import {
  dayBefore,
  measureDetail,
  measureKeyOf,
  measureLabel,
  measureVersion,
  rollCall,
} from './vote-fixture-builders';

// SCR-measures-slug's states: measures of the invented senate of ZZ, with no member list.

const SHARE_MENU_CLOSED: ShareMenuViewModel = {
  open: false,
  items: [],
  notice: null,
  onSelect: noop,
  onClose: noop,
};

function ready(
  measure: MeasureDetail,
  over: Partial<MeasureReadyData> = {},
  state: { stale?: boolean } = {},
): MeasureViewModel {
  return {
    status: 'ready',
    data: {
      measure,
      focus: null,
      share: noop,
      shareMenu: SHARE_MENU_CLOSED,
      publicPage: null,
      onRefresh: noop,
      ...over,
    },
    refreshing: false,
    stale: state.stale ?? false,
  };
}

const READY = measureDetail({ n: 101 });

export const measureLoading: MeasureViewModel = { status: 'loading' };

// One version, one label, one roll call.
export const measureReady: MeasureViewModel = ready(READY);

// Two text versions, a label made from each, and a roll call on each: the introduced text read in
// the senate, then the text the other chamber sent back.
export const measureTwoVersions: MeasureViewModel = ready(
  measureDetail({
    n: 104,
    title: 'An act concerning fixture program A and the counties that run it',
    versions: [
      measureVersion({ n: 104, code: 'ih', date: dayBefore(120) }),
      measureVersion({ n: 104, code: 'eh', date: dayBefore(30) }),
    ],
    labels: [
      measureLabel({ n: 104, versionCode: 'ih', topic: TOPIC_A }),
      measureLabel({
        n: 104,
        versionCode: 'eh',
        topic: TOPIC_B,
        effect: line('record.effect', { phrase: TOPIC_B.effect }),
      }),
    ],
    rollCalls: [
      rollCall({ n: 104, date: dayBefore(0), versionCode: 'eh', motion: 'On concurrence' }),
      rollCall({
        n: 105,
        date: dayBefore(90),
        versionCode: 'ih',
        motion: 'On final passage',
        tallies: { yes: 26, no: 23, present: 1, notVoting: 0 },
      }),
    ],
  }),
);

// A larger bill labelled by division: the label says it carries other provisions.
export const measureMixed: MeasureViewModel = ready(
  measureDetail({
    n: 108,
    title: 'The general appropriations act',
    labels: [
      measureLabel({
        n: 108,
        clean: 'mixed',
        cleanQuote: 'Division C of the act sets the budgets of every state agency for the year.',
        effect: null,
      }),
    ],
    rollCalls: [rollCall({ n: 108, counted: false, notCountedReason: 'no_version' })],
  }),
);

// A listed body: no effect and no counted line.
export const measureListed: MeasureViewModel = ready(
  measureDetail({
    n: 102,
    stage: 'listed',
    labels: [measureLabel({ n: 102, status: 'tagged', effect: null })],
    rollCalls: [rollCall({ n: 102, counted: null, notCountedReason: null })],
  }),
);

// Two roll calls of a special kind, with results as sources write them: a tag for each kind.
export const measureVoteKinds: MeasureViewModel = ready(
  measureDetail({
    n: 110,
    rollCalls: [
      rollCall({
        n: 110,
        motion: 'Motion to table the amendment',
        kind: 'procedure',
        plainWords: line('record.procedural_vote'),
        tallies: { yes: 46, no: 3, present: 0, notVoting: 1 },
        contest: 'lopsided',
        result: 'pass',
        counted: false,
        notCountedReason: 'motion_kind',
      }),
      rollCall({
        n: 111,
        date: dayBefore(4),
        tallies: { yes: 2, no: 47, present: 0, notVoting: 1 },
        contest: 'lopsided',
        result: 'fail',
        counted: false,
        notCountedReason: 'not_contested',
      }),
    ],
  }),
);

// A held measure: every label in its place reads Under review, with no quote, family or effect.
export const measureUnderReview: MeasureViewModel = ready(
  measureDetail({
    n: 103,
    labels: [
      measureLabel({
        n: 103,
        familyId: null,
        country: null,
        cleanQuote: null,
        quote: null,
        quoteSource: null,
        effect: null,
        underReview: true,
      }),
    ],
    rollCalls: [rollCall({ n: 103 })],
  }),
);

// One change: a disputed label upheld, from a tag to a direction.
export const measureChanged: MeasureViewModel = ready(
  measureDetail({
    n: 106,
    changes: [
      {
        id: '01890000-0000-7000-8000-0000000000e1',
        kind: 'label_change',
        date: '2026-11-04',
        targetType: 'measure_label',
        subject: {
          kind: 'measure',
          key: measureKeyOf(106),
          name: 'ZZ 106',
          href: `/measures/${measureSlugOf(106)}`,
        },
        line: line('record.label_changed', {
          date: '2026-11-04',
          reason: 'dispute_upheld',
          oldForm: 'tagged',
          oldTopic: TOPIC_A.name,
          oldRubricPhrase: null,
          oldName: null,
          newForm: 'directed',
          newTopic: TOPIC_A.name,
          newRubricPhrase: TOPIC_A.reverse,
          newName: null,
        }),
      },
    ],
  }),
);

// No roll call loaded for the measure yet.
export const measureNoRollCalls: MeasureViewModel = ready(measureDetail({ n: 107, rollCalls: [] }));

// A version with no date, a roll call with no result and a measure with no session.
export const measureAllUnknown: MeasureViewModel = ready(
  measureDetail({
    n: 109,
    session: null,
    versions: [measureVersion({ n: 109, date: null })],
    rollCalls: [
      rollCall({
        n: 109,
        result: null,
        tallies: { yes: 25, no: 24, present: null, notVoting: null },
      }),
    ],
  }),
);

export const measureNotFound: MeasureViewModel = { status: 'notFound' };

// The web with no session: the public footer.
export const measureLoggedOut: MeasureViewModel = ready(READY, {
  publicPage: publicPageVisitor,
});

export const measureError: MeasureViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const measureOffline: MeasureViewModel = { status: 'offline', onRetry: noop };

export const measureStale: MeasureViewModel = ready(READY, {}, { stale: true });

// Opened from a label's link: the labels block is the one the link names.
export const measureLabelFocused: MeasureViewModel = ready(READY, {
  focus: { param: 'label', value: '1' },
});
