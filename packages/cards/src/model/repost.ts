import type { PostView, RepostEntry, TFunction, UserSummary } from '@citizenrun/shared';

// CARD-repost and CARD-office-share: the line over a reposted post and over a shared office. Neither
// draws a canvas.

/** A user as a header names them: their name, or their handle behind an at sign when they gave none. */
function nameOf(user: UserSummary): string {
  return user.name ?? `@${user.handle}`;
}

/**
 * The line over a repost: who reposted it. One repost names its author, two name both, and more
 * name the first and count the rest. With no entry to name there is no line.
 */
export function repostHeaderLine(
  entry: { reposts: readonly RepostEntry[]; repostCount: number },
  t: TFunction,
): string {
  const [first, second] = entry.reposts;
  if (first === undefined) {
    return '';
  }
  const name = nameOf(first.author);
  if (entry.repostCount <= 1) {
    return t('cards:repost.one', { name });
  }
  if (entry.repostCount === 2 && second !== undefined) {
    return t('cards:repost.two', { first: name, second: nameOf(second.author) });
  }
  return t('cards:repost.more', { name, count: entry.repostCount - 1 });
}

/** The line over an office share: who shared the office. */
export function officeShareHeaderLine(post: PostView, t: TFunction): string {
  return t('cards:repost.sharedOffice', { name: nameOf(post.author) });
}
