import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RecordReportSheetProps } from './record-report-sheet';

const press = (): void => undefined;
const type = (): void => undefined;

// The reasons a money row accepts, in the order they are listed.
const REASONS = [
  { value: 'wrong_value', label: 'The value shown is wrong' },
  { value: 'wrong_person', label: 'This belongs to another person' },
  { value: 'not_netted', label: 'A refund or a voided contribution is not taken off' },
] as const;

const SOURCE = {
  label: 'Link to the official source',
  helper: 'An https link on the official site.',
  value: '',
  error: null,
  onChange: type,
};
const NOTE = { label: 'Add details (optional)', value: '', onChange: type };
const LINK = 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1000001/';

// Every committee here is invented.
const IDLE = {
  open: true,
  onClose: press,
  title: 'Report a problem',
  subject: 'Fixture Committee A PAC',
  accepted: 'Accepted: the FEC filing or amendment, or the state report.',
  notAccepted:
    'Not accepted: a request to remove an accurate vote or row, or a claim about why a vote was cast or money was given.',
  reasons: REASONS,
  reason: null,
  onReasonChange: type,
  source: SOURCE,
  note: NOTE,
  helper: null,
  submitLabel: 'Send report',
  onSubmit: press,
  busy: false,
  error: null,
  sent: null,
} as const satisfies Omit<RecordReportSheetProps, 'testID'>;

const FILLED = {
  ...IDLE,
  reason: 'wrong_value',
  source: { ...SOURCE, value: LINK },
} as const satisfies Omit<RecordReportSheetProps, 'testID'>;

const SENT = {
  title: 'Report sent.',
  due: 'A decision is due by Friday, December 11, 2026.',
  doneLabel: 'Done',
};

export const STATES = {
  // Nothing is chosen and nothing is typed: the report cannot be sent yet.
  idle: { ...IDLE, testID: 'gallery.record-report-sheet-idle' },
  // A target with one reason: no choice is drawn, and that reason is the one sent.
  oneReason: {
    ...IDLE,
    accepted: "Accepted: the committee's own published description, or its FEC registration.",
    reasons: [],
    reason: 'wrong_value',
    testID: 'gallery.record-report-sheet-one-reason',
  },
  // A family's lines: one reason, so no choice is drawn, and the line that says where one vote or
  // one measure is reported instead.
  claimHelper: {
    ...IDLE,
    subject: 'Fixture topic A, Fixture Senate',
    accepted: 'Accepted: the official roll-call page, journal page or bill text for this measure.',
    reasons: [],
    reason: 'wrong_value',
    helper: 'To report one vote or one measure, use Report a problem on its row.',
    testID: 'gallery.record-report-sheet-claim-helper',
  },
  // The link was refused: the sentence stands under the link field.
  invalidLink: {
    ...FILLED,
    source: {
      ...SOURCE,
      value: 'https://fixture.example/a-news-story',
      error: 'That link is not on an official site for this item.',
    },
    testID: 'gallery.record-report-sheet-invalid-link',
  },
  sending: { ...FILLED, busy: true, testID: 'gallery.record-report-sheet-sending' },
  // The report was not taken, for a reason that is not the link's.
  error: {
    ...FILLED,
    error: 'New accounts can do this after their first 24 hours.',
    testID: 'gallery.record-report-sheet-error',
  },
  // The report placed a hold: the item reads "Under review" at once.
  sentHeld: {
    ...FILLED,
    sent: {
      ...SENT,
      body: 'This item now reads Under review until the report is checked against the source.',
    },
    testID: 'gallery.record-report-sheet-sent-held',
  },
  // The report is in the queue and nothing is held.
  sentQueued: {
    ...FILLED,
    sent: { ...SENT, body: 'The report is checked against the source.' },
    testID: 'gallery.record-report-sheet-sent-queued',
  },
} as const satisfies Readonly<Record<string, RecordReportSheetProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
