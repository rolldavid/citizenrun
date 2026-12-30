import { describe, expect, it } from 'vitest';
import { EMAIL_CHANNEL_TYPES, NotificationSettingsSchema } from '../schemas/me.ts';
import {
  MESSAGE_PREVIEWS_DEFAULT,
  NOTIFICATION_SETTING_DEFAULTS,
  OFFICE_NEWS_TYPES,
  applyNotificationSettingsUpdate,
  noticeWanted,
  resolveNotificationSetting,
  resolveNotificationSettings,
} from './settings.ts';

const TABLE_ORDER = [
  'like',
  'comment',
  'reply',
  'repost',
  'follow',
  'tag',
  'help_offer',
  'new_filing',
  'public_declaration',
  'claim_prompt',
  'new_registration',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
  'deadline_reminder',
  'deadline_changed',
  'claim_decision',
  'report_outcome',
  'account_notice',
  'message',
];

const EMAIL_DEFAULTS: Record<string, boolean | null> = {
  deadline_reminder: false,
  deadline_changed: true,
  account_notice: true,
};

function expectedDefaults(): { type: string; push: boolean; email: boolean | null }[] {
  return TABLE_ORDER.map((type) => ({ type, push: true, email: EMAIL_DEFAULTS[type] ?? null }));
}

describe('resolveNotificationSettings', () => {
  it('defaults', () => {
    const resolved = resolveNotificationSettings({});
    expect(resolved).toEqual({ items: expectedDefaults(), messagePreviews: true });
    expect(MESSAGE_PREVIEWS_DEFAULT).toBe(true);
    expect(NotificationSettingsSchema.parse(resolved)).toEqual(resolved);
    for (const stored of [null, undefined, 'x', [], 3, true]) {
      expect(resolveNotificationSettings(stored)).toEqual(resolved);
    }
  });

  it('the defaults table gives an email default exactly to the email channel types', () => {
    const withEmail = Object.entries(NOTIFICATION_SETTING_DEFAULTS)
      .filter(([, value]) => value.email !== null)
      .map(([type]) => type);
    expect(withEmail.sort()).toEqual([...EMAIL_CHANNEL_TYPES].sort());
    expect(Object.keys(NOTIFICATION_SETTING_DEFAULTS)).toEqual(TABLE_ORDER);
  });

  it('stored values win', () => {
    const resolved = resolveNotificationSettings({
      deadline_reminder: { push: true, email: true },
      like: { push: false },
      message_previews: false,
    });
    expect(resolved.messagePreviews).toBe(false);
    expect(resolved.items).toEqual(
      expectedDefaults().map((item) => {
        if (item.type === 'deadline_reminder') {
          return { ...item, email: true };
        }
        if (item.type === 'like') {
          return { ...item, push: false };
        }
        return item;
      }),
    );
  });

  it('malformed and foreign entries are ignored', () => {
    const resolved = resolveNotificationSettings({
      like: { push: 'no', email: true },
      admin_alert: { push: false },
      unknown: {},
      comment: 'off',
      reply: null,
      repost: [false],
      message: { push: false, email: true },
      message_previews: 'no',
    });
    expect(resolved.items.find((item) => item.type === 'like')).toEqual({
      type: 'like',
      push: true,
      email: null,
    });
    expect(resolved.items.find((item) => item.type === 'message')).toEqual({
      type: 'message',
      push: false,
      email: null,
    });
    expect(resolved.items.map((item) => item.type)).toEqual(TABLE_ORDER);
    expect(resolved.items.filter((item) => item.type !== 'message')).toEqual(
      expectedDefaults().filter((item) => item.type !== 'message'),
    );
    expect(resolved.messagePreviews).toBe(true);
  });
});

describe('resolveNotificationSetting', () => {
  it('the end of a government follows the switches of a changed deadline', () => {
    expect(resolveNotificationSetting({}, 'government_ends', 'push')).toBe(true);
    expect(resolveNotificationSetting({}, 'government_ends', 'email')).toBe(true);
    const off = { deadline_changed: { push: false, email: false } };
    expect(resolveNotificationSetting(off, 'government_ends', 'push')).toBe(false);
    expect(resolveNotificationSetting(off, 'government_ends', 'email')).toBe(false);
    // It has no switch of its own: a stored one is never read.
    const own = { government_ends: { push: false, email: false } };
    expect(resolveNotificationSetting(own, 'government_ends', 'push')).toBe(true);
  });

  it('one flag', () => {
    expect(resolveNotificationSetting({}, 'like', 'email')).toBe(false);
    expect(resolveNotificationSetting({}, 'deadline_changed', 'email')).toBe(true);
    expect(resolveNotificationSetting({}, 'deadline_reminder', 'email')).toBe(false);
    expect(resolveNotificationSetting({}, 'message', 'push')).toBe(true);
    expect(
      resolveNotificationSetting({ admin_alert: { push: false } }, 'admin_alert', 'push'),
    ).toBe(true);
    expect(
      resolveNotificationSetting(
        { admin_alert: { push: false, email: false } },
        'admin_alert',
        'email',
      ),
    ).toBe(true);
  });

  it('reads the stored value and ignores an email stored for a push-only type', () => {
    const stored = {
      like: { push: false, email: true },
      deadline_reminder: { push: true, email: true },
      account_notice: { push: false, email: false },
    };
    expect(resolveNotificationSetting(stored, 'like', 'push')).toBe(false);
    expect(resolveNotificationSetting(stored, 'like', 'email')).toBe(false);
    expect(resolveNotificationSetting(stored, 'deadline_reminder', 'email')).toBe(true);
    expect(resolveNotificationSetting(stored, 'account_notice', 'push')).toBe(false);
    expect(resolveNotificationSetting(stored, 'account_notice', 'email')).toBe(false);
    expect(resolveNotificationSetting('garbage', 'account_notice', 'email')).toBe(true);
  });

  it('news of offices pushes by default and has no email', () => {
    for (const type of [
      'new_registration',
      'new_vote',
      'new_money',
      'result_certified',
      'holder_changed',
    ] as const) {
      expect(NOTIFICATION_SETTING_DEFAULTS[type], type).toEqual({ push: true, email: null });
      expect(resolveNotificationSetting({}, type, 'push'), type).toBe(true);
      expect(resolveNotificationSetting({}, type, 'email'), type).toBe(false);
      // An email stored for one of them is ignored.
      expect(
        resolveNotificationSetting({ [type]: { push: true, email: true } }, type, 'email'),
        type,
      ).toBe(false);
      expect(resolveNotificationSetting({ [type]: { push: false } }, type, 'push'), type).toBe(
        false,
      );
    }
    const others = { new_vote: { push: false } };
    expect(resolveNotificationSetting(others, 'new_money', 'push')).toBe(true);
    expect(resolveNotificationSetting(others, 'new_registration', 'push')).toBe(true);
  });

  it('turning one of them off stores push only, and back on removes it', () => {
    const off = applyNotificationSettingsUpdate(
      {},
      { items: [{ type: 'new_vote', push: false, email: true }] },
    );
    expect(off).toEqual({ new_vote: { push: false } });
    expect(
      applyNotificationSettingsUpdate(off, { items: [{ type: 'new_vote', push: true }] }),
    ).toEqual({});
  });

  it('agrees with the full resolution for every type and channel', () => {
    const stored = { tag: { push: false }, deadline_changed: { push: false, email: false } };
    for (const item of resolveNotificationSettings(stored).items) {
      expect(resolveNotificationSetting(stored, item.type, 'push')).toBe(item.push);
      expect(resolveNotificationSetting(stored, item.type, 'email')).toBe(item.email === true);
    }
  });
});

describe('an account that chose before the switch was there', () => {
  const later = ['new_registration', 'new_vote', 'new_money'] as const;
  const latest = ['result_certified', 'holder_changed'] as const;
  const pushes = (stored: unknown) =>
    later.map((t) => resolveNotificationSetting(stored, t, 'push'));

  it('with news of offices off gets none of the three, and any other account gets them', () => {
    expect(pushes({ new_filing: { push: false } })).toEqual([false, false, false]);
    expect(pushes({})).toEqual([true, true, true]);
    expect(pushes({ public_declaration: { push: false } })).toEqual([true, true, true]);
    expect(pushes({ new_filing: { push: false }, new_vote: { push: true } })).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('gets no results and no new holders with news of offices off, and each has its own switch', () => {
    for (const type of latest) {
      expect(resolveNotificationSetting({ new_filing: { push: false } }, type, 'push')).toBe(false);
      expect(resolveNotificationSetting({}, type, 'push')).toBe(true);
    }
    const off = applyNotificationSettingsUpdate(
      {},
      { items: [{ type: 'result_certified', push: false }] },
    );
    expect(off).toEqual({ result_certified: { push: false } });
    expect(resolveNotificationSetting(off, 'holder_changed', 'push')).toBe(true);
  });

  it('another change leaves the stored form as it is', () => {
    const stored = { new_filing: { push: false } };
    expect(
      applyNotificationSettingsUpdate(stored, { items: [{ type: 'like', push: false }] }),
    ).toEqual({ like: { push: false }, new_filing: { push: false } });
  });

  it('an older app, which knows none of the three, moves them with new filings', () => {
    const items = (push: boolean) => ({
      items: ['new_filing', 'public_declaration', 'claim_prompt'].map((type) => ({
        type,
        push,
      })) as never,
    });
    const off = applyNotificationSettingsUpdate({}, items(false));
    expect(off).toEqual({
      new_filing: { push: false },
      public_declaration: { push: false },
      claim_prompt: { push: false },
    });
    expect(pushes(off)).toEqual([false, false, false]);
    expect(applyNotificationSettingsUpdate(off, items(true))).toEqual({});
    // A choice made in a newer app stays.
    const chosen = applyNotificationSettingsUpdate({ new_vote: { push: false } }, items(false));
    expect(pushes(chosen)).toEqual([false, false, false]);
    expect(pushes(applyNotificationSettingsUpdate(chosen, items(true)))).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("one switch never moves another row's", () => {
    const officesOff = applyNotificationSettingsUpdate(
      {},
      { items: ['new_filing', 'new_registration'].map((type) => ({ type, push: false })) as never },
    );
    expect(officesOff).toEqual({
      new_filing: { push: false },
      new_vote: { push: true },
      new_money: { push: true },
      result_certified: { push: true },
      holder_changed: { push: true },
    });
    expect(pushes(officesOff)).toEqual([false, true, true]);
    const officesOn = applyNotificationSettingsUpdate(
      { new_filing: { push: false } },
      { items: ['new_filing', 'new_registration'].map((type) => ({ type, push: true })) as never },
    );
    expect(pushes(officesOn)).toEqual([true, false, false]);
  });
});

describe('noticeWanted', () => {
  it('news of offices only while its switch is on, and any other notice always', () => {
    for (const type of OFFICE_NEWS_TYPES) {
      expect(noticeWanted({}, type), type).toBe(true);
      expect(noticeWanted({ [type]: { push: false } }, type), type).toBe(false);
    }
    expect(noticeWanted({ new_filing: { push: false } }, 'new_money')).toBe(false);
    // The switch of these is of the push: the row in Activity is their record.
    for (const type of [
      'like',
      'claim_prompt',
      'claim_decision',
      'account_notice',
      'admin_alert',
    ]) {
      expect(noticeWanted({ [type]: { push: false } }, type), type).toBe(true);
    }
  });

  it('news of a candidacy follows the switch of filings, for the notice and for its push', () => {
    const off = { new_filing: { push: false } };
    expect(noticeWanted({}, 'candidacy_changed')).toBe(true);
    expect(noticeWanted(off, 'candidacy_changed')).toBe(false);
    expect(resolveNotificationSetting({}, 'candidacy_changed', 'push')).toBe(true);
    expect(resolveNotificationSetting(off, 'candidacy_changed', 'push')).toBe(false);
    expect(resolveNotificationSetting({}, 'candidacy_changed', 'email')).toBe(false);
    // It has no switch of its own, so the settings an app reads stay a list of the same length.
    expect(Object.keys(NOTIFICATION_SETTING_DEFAULTS)).not.toContain('candidacy_changed');
  });

  it('a push about a chat follows the switch of messages, and its row is written either way', () => {
    const off = { message: { push: false } };
    for (const type of ['group_invited', 'room_reply', 'group_active'] as const) {
      expect(resolveNotificationSetting({}, type, 'push'), type).toBe(true);
      expect(resolveNotificationSetting(off, type, 'push'), type).toBe(false);
      expect(resolveNotificationSetting({}, type, 'email'), type).toBe(false);
      expect(Object.keys(NOTIFICATION_SETTING_DEFAULTS)).not.toContain(type);
    }
    for (const type of ['new_chat', 'group_invited', 'discussion_added', 'room_reply']) {
      expect(noticeWanted(off, type), type).toBe(true);
    }
  });
});

describe('applyNotificationSettingsUpdate', () => {
  it("E-ME-16's stored forms", () => {
    const reminderOn = applyNotificationSettingsUpdate(
      {},
      { items: [{ type: 'deadline_reminder', email: true }] },
    );
    expect(reminderOn).toEqual({ deadline_reminder: { push: true, email: true } });
    expect(
      applyNotificationSettingsUpdate(reminderOn, {
        items: [{ type: 'deadline_reminder', email: false }],
      }),
    ).toEqual({});
    expect(applyNotificationSettingsUpdate({}, { messagePreviews: false })).toEqual({
      message_previews: false,
    });
    expect(applyNotificationSettingsUpdate({}, { items: [{ type: 'like', push: false }] })).toEqual(
      { like: { push: false } },
    );
    const stored = {
      like: { push: false },
      deadline_changed: { push: true, email: false },
      message_previews: false,
    };
    expect(applyNotificationSettingsUpdate(stored, {})).toEqual(stored);
  });

  it('one-click unsubscribe forms', () => {
    const unsubscribeAll = {
      items: EMAIL_CHANNEL_TYPES.map((type) => ({ type, email: false })),
    };
    const once = applyNotificationSettingsUpdate({}, unsubscribeAll);
    expect(once).toEqual({
      deadline_changed: { push: true, email: false },
      account_notice: { push: true, email: false },
    });
    expect(applyNotificationSettingsUpdate(once, unsubscribeAll)).toEqual(once);
  });

  it('keeps push and email together for an email type and drops foreign and malformed entries', () => {
    const merged = applyNotificationSettingsUpdate(
      {
        admin_alert: { push: false },
        unknown: { push: false },
        like: { push: 'no' },
        message: { push: true },
      },
      {
        items: [
          { type: 'account_notice', push: false },
          { type: 'message', push: false },
        ],
      },
    );
    expect(merged).toEqual({
      account_notice: { push: false, email: true },
      message: { push: false },
    });
  });

  it('turning previews back on removes the stored key', () => {
    expect(
      applyNotificationSettingsUpdate(
        { message_previews: false, like: { push: false } },
        { messagePreviews: true },
      ),
    ).toEqual({ like: { push: false } });
  });

  it('a stored result reads back as the update asked', () => {
    const stored = applyNotificationSettingsUpdate(
      {},
      {
        items: [
          { type: 'follow', push: false },
          { type: 'deadline_reminder', push: false, email: true },
        ],
        messagePreviews: false,
      },
    );
    const resolved = resolveNotificationSettings(stored);
    expect(resolved.messagePreviews).toBe(false);
    expect(resolved.items.find((item) => item.type === 'follow')).toEqual({
      type: 'follow',
      push: false,
      email: null,
    });
    expect(resolved.items.find((item) => item.type === 'deadline_reminder')).toEqual({
      type: 'deadline_reminder',
      push: false,
      email: true,
    });
  });
});
