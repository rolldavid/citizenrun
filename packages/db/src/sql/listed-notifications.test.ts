import { NotificationTypeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  FEED_NOTIFICATION_TYPES,
  OLDER_APP,
  drawnByEveryApp,
  unlistedNotificationTypes,
} from './listed-notifications.ts';

const WITH_CHATS = { hasChats: true };

describe('the types Activity lists', () => {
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
});
