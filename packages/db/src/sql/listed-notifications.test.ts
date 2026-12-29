import { afterEach, describe, expect, it } from 'vitest';
import { setFeedOpen } from '../feed-gate.ts';
import { FEED_NOTIFICATION_TYPES, unlistedNotificationTypes } from './listed-notifications.ts';

describe('unlistedNotificationTypes', () => {
  afterEach(() => {
    setFeedOpen(null);
  });

  it('leaves out the notices of the feed while the feed is not part of the app', () => {
    expect(unlistedNotificationTypes()).toEqual(['admin_alert', ...FEED_NOTIFICATION_TYPES]);
    expect(FEED_NOTIFICATION_TYPES).toEqual(['like', 'comment', 'reply', 'repost', 'tag']);
  });

  it('leaves out an admin alert alone with the feed open', () => {
    setFeedOpen(true);
    expect(unlistedNotificationTypes()).toEqual(['admin_alert']);
  });
});
