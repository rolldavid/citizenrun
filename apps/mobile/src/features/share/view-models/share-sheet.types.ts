import type { SharedThing } from '@citizenrun/shared';

export type { ShareTarget } from '@/lib/share-target';

export type ShareCardState =
  | { status: 'loading' }
  | { status: 'ready'; shared: SharedThing }
  | { status: 'failed'; onRetry: () => void }
  /** The API answered with no card. The link is offered all the same. */
  | { status: 'none' }
  /** The API knows no such thing, or a block hides it. */
  | { status: 'missing' };

/** Everything the window draws. A null handler is a control that is not offered. */
export type ShareSheetViewModel = {
  open: boolean;
  onClose: () => void;
  card: ShareCardState;
  onMessage: (() => void) | null;
  onCopy: (() => void) | null;
  onMore: (() => void) | null;
};
