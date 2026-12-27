import { LIMITS } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import {
  sharedHeld,
  sharedMoney,
  sharedOffice,
  sharedPerson,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';

import type { ShareSheetViewModel } from './share-sheet.types';

// The states of the share window, one to an export, for its previews and tests. Every person and place is invented,
// and every callback does nothing.

const EARLIER_ID = '01890000-0000-7000-8000-000000000821';
const NOTE = 'She answers every letter. Worth a look before the next meeting.';

const BASE = {
  open: true,
  onClose: noop,
  card: { status: 'ready', shared: sharedOffice },
  step: 'share',
  note: '',
  onNote: noop,
  refusal: null,
  earlier: null,
  sending: false,
  problem: null,
  onShare: noop,
  onSeeEarlier: noop,
  onMessage: noop,
  onCopy: noop,
  onMore: noop,
  onAccount: noop,
  onAccountBack: noop,
} satisfies ShareSheetViewModel;

export const shareOffice = BASE satisfies ShareSheetViewModel;
export const sharePerson = {
  ...BASE,
  card: { status: 'ready', shared: sharedPerson },
} satisfies ShareSheetViewModel;
export const shareVote = {
  ...BASE,
  card: { status: 'ready', shared: sharedVote },
  onMessage: null,
} satisfies ShareSheetViewModel;
export const shareMoney = {
  ...BASE,
  card: { status: 'ready', shared: sharedMoney },
  onMessage: null,
} satisfies ShareSheetViewModel;
export const shareWithWords = {
  ...BASE,
  card: { status: 'ready', shared: sharedPerson },
  note: NOTE,
} satisfies ShareSheetViewModel;
export const shareSending = {
  ...BASE,
  card: { status: 'ready', shared: sharedPerson },
  note: NOTE,
  sending: true,
} satisfies ShareSheetViewModel;
/** Shared on the Tuesday before: the window leads to it, and the words stay. */
export const shareEarlier = {
  ...BASE,
  card: { status: 'ready', shared: sharedPerson },
  note: NOTE,
  earlier: {
    postId: EARLIER_ID,
    createdAt: '2026-11-10T18:00:00Z',
    note: null,
    replaceable: false,
  },
} satisfies ShareSheetViewModel;
export const shareReplaces = {
  ...BASE,
  earlier: {
    postId: EARLIER_ID,
    createdAt: '2026-10-21T18:00:00Z',
    note: 'The deadline is close.',
    replaceable: true,
  },
} satisfies ShareSheetViewModel;
/** Shared already, with other words than the ones written now. */
export const shareOtherWords = {
  ...BASE,
  card: { status: 'ready', shared: sharedPerson },
  note: NOTE,
  earlier: {
    postId: EARLIER_ID,
    createdAt: '2026-11-10T18:00:00Z',
    note: 'She answers every letter.',
    replaceable: false,
  },
} satisfies ShareSheetViewModel;
/** Every letter a note may have: the field scrolls. */
export const shareLongWords = {
  ...BASE,
  note: `${NOTE} `.repeat(5).slice(0, LIMITS.repostNoteChars),
} satisfies ShareSheetViewModel;
export const shareUnderReview = {
  ...BASE,
  card: { status: 'ready', shared: sharedHeld },
  refusal: 'under_review',
  onMessage: null,
} satisfies ShareSheetViewModel;
/** Refused by an answer that holds no card, opened from a page that knew none. */
export const shareNotShareable = {
  ...BASE,
  card: { status: 'none' },
  refusal: 'not_shareable',
  onMessage: null,
} satisfies ShareSheetViewModel;
export const shareNotFound = {
  ...BASE,
  card: { status: 'none' },
  refusal: 'not_found',
  onMessage: null,
  onCopy: null,
  onMore: null,
} satisfies ShareSheetViewModel;
export const sharePaused = { ...BASE, refusal: 'paused' } satisfies ShareSheetViewModel;
export const shareOffline = {
  ...BASE,
  note: NOTE,
  problem: 'offline',
} satisfies ShareSheetViewModel;
/** No answer came in time. */
export const shareUnknown = {
  ...BASE,
  note: NOTE,
  problem: 'unknown',
} satisfies ShareSheetViewModel;
export const shareFailed = {
  ...BASE,
  note: NOTE,
  problem: 'rate_limited',
} satisfies ShareSheetViewModel;
export const shareLoading = {
  ...BASE,
  card: { status: 'loading' },
  onMessage: null,
} satisfies ShareSheetViewModel;
export const shareCardFailed = {
  ...BASE,
  card: { status: 'failed', onRetry: noop },
  onMessage: null,
} satisfies ShareSheetViewModel;
export const shareVisitor = { ...BASE, onMessage: null } satisfies ShareSheetViewModel;
export const shareAccount = {
  ...BASE,
  note: NOTE,
  step: 'account',
  onMessage: null,
} satisfies ShareSheetViewModel;
/** Closed: the preview screen shows the controls that open the real window. */
export const shareClosed = { ...BASE, open: false } satisfies ShareSheetViewModel;
/** A phone's app: its own share window holds Copy, so the row has two ways. */
export const sharePhoneApp = { ...BASE, onCopy: null } satisfies ShareSheetViewModel;
