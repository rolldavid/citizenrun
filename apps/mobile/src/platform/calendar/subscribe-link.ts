// Which feed link to offer (D-172): webcal: where the calendar app subscribes from a link (Apple devices),
// https: elsewhere, where calendars add a feed by URL. The link carries the calendar token and is never kept.

const APPLE_DEVICE = /iPhone|iPad|iPod|Macintosh/;

export function subscribeLinkFor(
  target: 'ios' | 'android' | 'web',
  feed: { url: string; webcalUrl: string },
  userAgent: string | null,
): string {
  if (target === 'ios') {
    return feed.webcalUrl;
  }
  if (target === 'android') {
    return feed.url;
  }
  return userAgent !== null && APPLE_DEVICE.test(userAgent) ? feed.webcalUrl : feed.url;
}
