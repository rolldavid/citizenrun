import type {
  OfficeSummary,
  PostView,
  SharedItem,
  SharedThing,
  ShareType,
} from '@citizenrun/shared';

import type { FeedOrigin } from './navigation';
import { sharedOf } from './shared-of';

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

/**
 * What sharing a share passes on: the thing itself, with the reader's own words, never the first
 * sharer's. Null for a post of photos, and for a share whose thing is held or no longer on record.
 */
export function sharedAgain(post: PostView): ShareTarget | null {
  if (post.kind === 'office_share') {
    const office = post.sharedOffice;
    return office === null ? null : officeShareTarget(office);
  }
  const shared = sharedOf(post);
  if (shared === null || shared.state === 'under_review' || shared.state === 'gone') return null;
  return {
    type: shared.type,
    key: shared.key,
    ...(shared.href === null ? {} : { path: shared.href }),
    // A corrected fact is shared as it stands now, which the API says.
    known: shared.state === 'ok' ? shared : null,
    // A message carries an office as itself, and any other thing as the post that shared it.
    ...(shared.type === 'office' ? {} : { message: { type: 'post' as const, post } }),
  };
}

/** Whether a post is a share whose thing is held or gone, so nobody shares it again. */
export function isSharedOut(post: PostView): boolean {
  return sharedOf(post) !== null && sharedAgain(post) === null;
}
