// The view-model pieces the Funding section, the committee page, and the method pages share.
import type { ErrorCode } from '@citizenrun/shared';

/** A section drawn inside another screen. null in place of this type means the section is switched off. */
export type SectionState<T> =
  | { status: 'loading' }
  | { status: 'error'; code: ErrorCode; onRetry: () => void }
  | { status: 'ready'; data: T; refreshing: boolean; stale: boolean };

/** Sharing one receipt: its stable link, never an image. */
export type ReceiptShare = { onShare: (itemUrl: string) => void } | null;

/** Where a deep link asks the screen to land (L-record-item-url's query parameters). */
export type ItemFocus = {
  param:
    | 'row'
    | 'link'
    | 'none'
    | 'committees'
    | 'vote'
    | 'family'
    | 'quote'
    | 'topicLine'
    | 'label'
    | 'topic'
    | 'fact'
    | 'platform';
  value: string;
} | null;
