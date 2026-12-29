import type { OfficeSummary, SharedItem, SharedThing, ShareType } from '@citizenrun/shared';

import type { FeedOrigin } from './navigation';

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

/** An office a page holds, as what its share is about and as what a message carries. */
export function officeShareTarget(office: OfficeSummary): ShareTarget {
  return {
    type: 'office',
    key: office.id,
    path: `/office/${office.slug}`,
    message: { type: 'office', office },
  };
}
