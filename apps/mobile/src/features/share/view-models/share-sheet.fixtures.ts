import { LIMITS } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import {
  sharedHeld,
  sharedMoney,
  sharedOffice,
  sharedPerson,
  sharedVote,
} from '@/ui/present/shared-thing.fixtures';
import { FIXTURE_NOW } from '@/ui/present/office-summary.fixtures';

import type { ShareSheetViewModel } from './share-sheet.types';

// The states of the share window, for its previews and tests. Every person and place is invented,
// and every callback does nothing.

/** The moment the fixtures are read at. */
export const SHARE_FIXTURE_NOW = FIXTURE_NOW;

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

/** Every state of the share window. */
export const shareSheetFixtures = {
  office: BASE,
  person: { ...BASE, card: { status: 'ready', shared: sharedPerson } },
  vote: { ...BASE, card: { status: 'ready', shared: sharedVote }, onMessage: null },
  money: { ...BASE, card: { status: 'ready', shared: sharedMoney }, onMessage: null },
  withWords: { ...BASE, card: { status: 'ready', shared: sharedPerson }, note: NOTE },
  sending: { ...BASE, card: { status: 'ready', shared: sharedPerson }, note: NOTE, sending: true },
  /** Shared on the Tuesday before: the window leads to it, and the words stay. */
  earlier: {
    ...BASE,
    card: { status: 'ready', shared: sharedPerson },
    note: NOTE,
    earlier: {
      postId: EARLIER_ID,
      createdAt: '2026-11-10T18:00:00Z',
      note: null,
      replaceable: false,
    },
  },
  replaces: {
    ...BASE,
    earlier: {
      postId: EARLIER_ID,
      createdAt: '2026-10-21T18:00:00Z',
      note: 'The deadline is close.',
      replaceable: true,
    },
  },
  /** Shared already, with other words than the ones written now. */
  otherWords: {
    ...BASE,
    card: { status: 'ready', shared: sharedPerson },
    note: NOTE,
    earlier: {
      postId: EARLIER_ID,
      createdAt: '2026-11-10T18:00:00Z',
      note: 'She answers every letter.',
      replaceable: false,
    },
  },
  /** Every letter a note may have: the field scrolls. */
  longWords: { ...BASE, note: `${NOTE} `.repeat(5).slice(0, LIMITS.repostNoteChars) },
  underReview: {
    ...BASE,
    card: { status: 'ready', shared: sharedHeld },
    refusal: 'under_review',
    onMessage: null,
  },
  /** Refused by an answer that holds no card, opened from a page that knew none. */
  notShareable: {
    ...BASE,
    card: { status: 'none' },
    refusal: 'not_shareable',
    onMessage: null,
  },
  notFound: {
    ...BASE,
    card: { status: 'none' },
    refusal: 'not_found',
    onMessage: null,
    onCopy: null,
    onMore: null,
  },
  paused: { ...BASE, refusal: 'paused' },
  offline: { ...BASE, note: NOTE, problem: 'offline' },
  /** No answer came in time. */
  unknown: { ...BASE, note: NOTE, problem: 'unknown' },
  failed: { ...BASE, note: NOTE, problem: 'rate_limited' },
  loading: { ...BASE, card: { status: 'loading' }, onMessage: null },
  cardFailed: { ...BASE, card: { status: 'failed', onRetry: noop }, onMessage: null },
  visitor: { ...BASE, onMessage: null },
  account: { ...BASE, note: NOTE, step: 'account', onMessage: null },
  /** Closed: the preview screen shows the controls that open the real window. */
  closed: { ...BASE, open: false },
  /** A phone's app: its own share window holds Copy, so the row has two ways. */
  phoneApp: { ...BASE, onCopy: null },
} satisfies Record<string, ShareSheetViewModel>;
