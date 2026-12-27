import type {
  ErrorCode,
  SharedItem,
  SharedThing,
  SharePreview,
  ShareType,
} from '@citizenrun/shared';

import type { FeedOrigin } from '@/lib/navigation';

/** What a page shares: the kind and the key as the API takes them, and what the page knows already. */
export type ShareTarget = {
  type: ShareType;
  key: string;
  /** The page a link leads to where no card names one: a thing that cannot be shared keeps its link. */
  path?: string;
  /** The card as far as the page knows it, drawn at once; the API's answer takes its place. */
  known?: SharedThing | null;
  /** What "Send in a message" attaches. An office is taken from the card; without one it is not offered. */
  message?: SharedItem | null;
  /** The feed item the share starts from. */
  feedOrigin?: FeedOrigin | null;
};

export type EarlierShare = NonNullable<SharePreview['earlier']>;

/** Why the main button is not offered. */
export type ShareRefusal = NonNullable<SharePreview['refusal']> | 'paused' | 'not_found';

/** What went wrong with a try. `unknown`: no answer came, so the share may stand or not. */
export type ShareProblem = 'offline' | 'unknown' | ErrorCode;

export type ShareCardState =
  | { status: 'loading' }
  | { status: 'ready'; shared: SharedThing }
  | { status: 'failed'; onRetry: () => void }
  /** The API answered with no card: the thing cannot be shared, and the refusal says why. */
  | { status: 'none' };

/** Everything the window draws. A null handler is a control that is not offered. */
export type ShareSheetViewModel = {
  open: boolean;
  onClose: () => void;
  card: ShareCardState;
  /** `account`: a visitor pressed the main button and is asked for an account in the same window. */
  step: 'share' | 'account';
  note: string;
  onNote: (text: string) => void;
  refusal: ShareRefusal | null;
  earlier: EarlierShare | null;
  sending: boolean;
  /** What went wrong with the last try; the words stay. */
  problem: ShareProblem | null;
  onShare: () => void;
  onSeeEarlier: () => void;
  onMessage: (() => void) | null;
  onCopy: (() => void) | null;
  onMore: (() => void) | null;
  onAccount: () => void;
  onAccountBack: () => void;
};
