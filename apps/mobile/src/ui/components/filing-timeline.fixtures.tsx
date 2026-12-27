import type { ColorToken } from '@/ui/tokens';

import type { FilingTimelineProps, FilingTimelineStatus } from './filing-timeline';
import type { InteractionPreviewState } from './pressable';

/**
 * The steps of an invented candidacy, as a screen passes them: the words and the date as written,
 * each date with its weekday.
 */
const COMMITTEE = {
  status: 'committee_registered',
  label: 'Registered a campaign committee',
  date: 'Tue, Jan 12, 2027',
  reached: true,
} as const;
const FILED = { status: 'filed', label: 'Filed', date: 'Wed, Mar 3, 2027', reached: true } as const;
const QUALIFIED = {
  status: 'qualified',
  label: 'Qualified',
  date: 'Sat, Mar 20, 2027',
  reached: true,
} as const;
const ON_BALLOT = {
  status: 'on_ballot',
  label: 'On the ballot',
  date: 'Fri, Apr 2, 2027',
  reached: true,
} as const;

export const STATES = {
  filedOnly: { steps: [FILED], testID: 'gallery.filing-timeline-filed-only' },
  fullPath: {
    steps: [
      COMMITTEE,
      FILED,
      QUALIFIED,
      ON_BALLOT,
      { status: 'won', label: 'Won', date: 'Tue, Nov 2, 2027', reached: true },
    ],
    testID: 'gallery.filing-timeline-full-path',
  },
  lost: {
    steps: [
      FILED,
      QUALIFIED,
      { status: 'lost', label: 'Lost', date: 'Tue, Nov 2, 2027', reached: true },
    ],
    testID: 'gallery.filing-timeline-lost',
  },
  withdrawn: {
    steps: [
      FILED,
      { status: 'withdrawn', label: 'No longer running', date: 'Fri, Apr 9, 2027', reached: true },
    ],
    testID: 'gallery.filing-timeline-withdrawn',
  },
  disqualified: {
    steps: [
      FILED,
      { status: 'disqualified', label: 'Disqualified', date: 'Sat, Mar 27, 2027', reached: true },
    ],
    testID: 'gallery.filing-timeline-disqualified',
  },
  // A top-two primary.
  advanced: {
    steps: [
      FILED,
      { status: 'advanced', label: 'Advanced', date: 'Tue, Aug 3, 2027', reached: true },
    ],
    testID: 'gallery.filing-timeline-advanced',
  },
  committeeOnly: { steps: [COMMITTEE], testID: 'gallery.filing-timeline-committee-only' },
  // A list that skips a stage: only what it states is drawn.
  skippedStage: {
    steps: [QUALIFIED, ON_BALLOT],
    testID: 'gallery.filing-timeline-skipped-stage',
  },
  // The list gives no date for the filing: none is shown.
  unknownDate: {
    steps: [{ ...FILED, date: null }, QUALIFIED],
    testID: 'gallery.filing-timeline-unknown-date',
  },
  notReached: {
    steps: [
      FILED,
      { ...QUALIFIED, date: null, reached: false },
      { ...ON_BALLOT, date: null, reached: false },
    ],
    testID: 'gallery.filing-timeline-not-reached',
  },
  unknownStatus: {
    steps: [
      FILED,
      {
        status: 'runoff' as FilingTimelineStatus, // stands for a value newer than this build
        label: 'Status changed',
        date: 'Tue, Jun 8, 2027',
        reached: true,
      },
    ],
    testID: 'gallery.filing-timeline-unknown-status',
  },
  // A label of 80 characters wraps.
  longLabel: {
    steps: [
      FILED,
      {
        ...QUALIFIED,
        label: 'Qualified for the general election ballot once the county board checked the list',
      },
    ],
    testID: 'gallery.filing-timeline-long-label',
  },
} as const satisfies Readonly<Record<string, FilingTimelineProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
