import { NotificationTypeSchema } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { setFeedOpen } from '../feed-gate.ts';
import {
  FEED_NOTIFICATION_TYPES,
  OLDER_APP,
  drawnByEveryApp,
  unlistedNotificationTypes,
} from './listed-notifications.ts';

const WITH_CHATS = { hasChats: true };

describe('the types Activity lists', () => {
  afterEach(() => {
    setFeedOpen(null);
  });

  it('an older app is given no type it cannot draw, and its pushes leave that type out too', () => {
    expect(unlistedNotificationTypes(OLDER_APP, true)).toContain('candidacy_changed');
    expect(unlistedNotificationTypes(WITH_CHATS, true)).not.toContain('candidacy_changed');
    const newer = NotificationTypeSchema.options.filter((type) => !drawnByEveryApp(type));
    expect(newer).toContain('candidacy_changed');
    expect(newer).not.toContain('new_filing');
    for (const type of newer) {
      expect(unlistedNotificationTypes(OLDER_APP, true), type).toContain(type);
      expect(unlistedNotificationTypes(WITH_CHATS, true), type).not.toContain(type);
    }
  });

  it('the notices of the feed leave with it, for every app at once, and no other goes with them', () => {
    expect([...FEED_NOTIFICATION_TYPES].sort()).toEqual([
      'comment',
      'like',
      'reply',
      'repost',
      'tag',
    ]);
    for (const reader of [OLDER_APP, WITH_CHATS]) {
      const listed = new Set(unlistedNotificationTypes(reader, true));
      const without = unlistedNotificationTypes(reader, false);
      expect(without.filter((type) => !listed.has(type)).sort()).toEqual(
        [...FEED_NOTIFICATION_TYPES].sort(),
      );
      for (const kept of ['follow', 'help_offer', 'account_notice', 'report_outcome']) {
        expect(without).not.toContain(kept);
      }
    }
  });

  it('leaves out the notices of the feed while the feed is not part of the app', () => {
    const closed = unlistedNotificationTypes(WITH_CHATS);
    expect(closed).toEqual(['admin_alert', ...FEED_NOTIFICATION_TYPES]);
    expect(unlistedNotificationTypes(OLDER_APP)).toEqual(expect.arrayContaining([...closed]));
  });

  it('leaves out an admin alert alone with the feed open', () => {
    setFeedOpen(true);
    expect(unlistedNotificationTypes(WITH_CHATS)).toEqual(['admin_alert']);
  });
});
