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

const BASE = {
  open: true,
  onClose: noop,
  card: { status: 'ready', shared: sharedOffice },
  onMessage: noop,
  onCopy: noop,
  onMore: noop,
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
export const shareUnderReview = {
  ...BASE,
  card: { status: 'ready', shared: sharedHeld },
  onMessage: null,
} satisfies ShareSheetViewModel;
/** An answer that holds no card, opened from a page that knew none. */
export const shareNoCard = {
  ...BASE,
  card: { status: 'none' },
  onMessage: null,
} satisfies ShareSheetViewModel;
export const shareNotFound = {
  ...BASE,
  card: { status: 'missing' },
  onMessage: null,
  onCopy: null,
  onMore: null,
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
/** Closed: the preview screen shows the controls that open the real window. */
export const shareClosed = { ...BASE, open: false } satisfies ShareSheetViewModel;
/** A phone's app: its own share window holds Copy, so the row has two ways. */
export const sharePhoneApp = { ...BASE, onCopy: null } satisfies ShareSheetViewModel;
