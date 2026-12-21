import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { ReportSheetProps } from './report-sheet';

const press = (): void => undefined;

/** The reasons a post is reported for, in the order they are offered. */
const REASONS = [
  { value: 'harassment', label: 'Harassment' },
  { value: 'threat', label: 'A threat of violence' },
  { value: 'doxxing', label: "Sharing someone's private information" },
  { value: 'impersonation', label: 'Pretending to be someone else' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violent or graphic content' },
  {
    value: 'voting_misinfo',
    label: 'False information about voting',
    helper: 'False claims about how, when or where to vote',
  },
  { value: 'spam', label: 'Spam' },
  { value: 'copyright', label: 'Copyright infringement' },
  {
    value: 'intimate_image',
    label: 'An intimate image shared without consent',
    helper: 'A private or sexual photo or video of someone, shared without their consent',
  },
  { value: 'under_18', label: 'Someone under 18' },
  {
    value: 'child_safety',
    label: "A child's safety",
    helper: 'Anything that sexualises, exploits or endangers a child',
  },
  {
    value: 'manipulated_media',
    label: 'Altered or AI-made media',
    helper: 'A photo or video changed to mislead',
  },
  { value: 'other', label: 'Something else' },
] as const;

/** One sentence of 108 characters; nine of them with a space between are 980. */
const DETAIL_SENTENCE =
  'The same account posts one link under every water board post, a dozen times a day, and never answers anyone.';

/** The sheet open with nothing picked and nothing typed. */
const CHOOSING = {
  open: true,
  onClose: press,
  title: 'Report this post',
  reasons: REASONS,
  reason: null,
  onReasonChange: press,
  detail: '',
  onDetailChange: press,
  detailLabel: 'Add details (optional)',
  submitLabel: 'Send report',
  onSubmit: press,
  busy: false,
  error: null,
  sent: null,
  links: [
    {
      label: 'Content policy',
      href: 'https://example.test/content-policy',
      external: true,
      testID: 'gallery.report-policy',
    },
  ],
} as const;

export const STATES = {
  choosing: { ...CHOOSING, testID: 'gallery.report-sheet-choosing' },
  chosen: { ...CHOOSING, reason: 'spam', testID: 'gallery.report-sheet-chosen' },
  // Close to the most a person may type: the count shows.
  withDetail: {
    ...CHOOSING,
    reason: 'spam',
    detail: Array.from({ length: 9 }, () => DETAIL_SENTENCE).join(' '),
    testID: 'gallery.report-sheet-with-detail',
  },
  // A message is reported with the messages around it: one line says so before the reasons.
  withNote: {
    ...CHOOSING,
    title: 'Report this message',
    note: 'The messages around this one are included so a moderator can review it.',
    testID: 'gallery.report-sheet-with-note',
  },
  sending: { ...CHOOSING, reason: 'spam', busy: true, testID: 'gallery.report-sheet-sending' },
  error: {
    ...CHOOSING,
    reason: 'spam',
    error: 'You have sent a lot of reports today. Try again tomorrow.',
    testID: 'gallery.report-sheet-error',
  },
  sent: {
    ...CHOOSING,
    reason: 'spam',
    sent: {
      title: 'Report sent.',
      body: 'We review reports within 24 hours and will tell you the outcome in Activity.',
      doneLabel: 'Done',
    },
    testID: 'gallery.report-sheet-sent',
  },
} as const satisfies Readonly<Record<string, ReportSheetProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
