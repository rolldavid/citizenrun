import {
  EMAIL_CHANNEL_TYPES,
  OFFICE_NEWS_TYPES,
  SettableNotificationTypeSchema,
  applyNotificationSettingsUpdate,
  resolveNotificationSettings,
} from '@citizenrun/shared';
import type { NotificationSettings } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  NOTIFICATION_GROUPS,
  NOTIFICATION_ROWS,
  emailUpdate,
  isEmailRow,
  pushUpdate,
  rowEmailOn,
  rowPushOn,
} from './notification-rows';
import type { NotificationRowId } from './notification-rows';

const DEFAULTS = resolveNotificationSettings({});
const ROW_IDS: readonly NotificationRowId[] = [
  'offices',
  'money_votes',
  'results',
  'holders',
  'deadline_reminder',
  'deadline_changed',
  'help',
  'messages',
  'followers',
  'account',
];

function withPush(
  settings: NotificationSettings,
  type: string,
  push: boolean,
): NotificationSettings {
  return {
    ...settings,
    items: settings.items.map((item) => (item.type === type ? { ...item, push } : item)),
  };
}

describe('the notification rows', () => {
  it('covers every settable type once, and none of the feed', () => {
    const covered = NOTIFICATION_ROWS.flatMap((row) => row.types);
    expect(new Set(covered).size).toBe(covered.length);
    const feed = ['like', 'comment', 'reply', 'repost', 'tag'];
    expect([...covered, ...feed].sort()).toEqual(
      [...SettableNotificationTypeSchema.options].sort(),
    );
    expect(covered).toHaveLength(16);
  });

  it('every row stands in one group, in the order of the rows', () => {
    expect(NOTIFICATION_GROUPS.map((group) => group.id)).toEqual([
      'races',
      'own_run',
      'chats',
      'account',
    ]);
    expect(NOTIFICATION_GROUPS.flatMap((group) => group.rows)).toEqual(ROW_IDS);
  });

  it('what was switched off before the rows were gathered anew is still off', () => {
    // The rows of the version before, each written by one switch.
    const earlier = {
      social: ['like', 'comment', 'reply', 'repost', 'follow'],
      tags_help: ['tag', 'help_offer'],
      messages: ['message'],
      offices: ['new_filing', 'public_declaration', 'claim_prompt', 'new_registration'],
    } as const;
    const now = {
      social: 'followers',
      tags_help: 'help',
      messages: 'messages',
      offices: 'offices',
    } as const;
    for (const row of Object.keys(earlier) as (keyof typeof earlier)[]) {
      const stored = applyNotificationSettingsUpdate(
        {},
        { items: earlier[row].map((type) => ({ type, push: false })) },
      );
      const settings = resolveNotificationSettings(stored);
      const off = ROW_IDS.filter((id) => !rowPushOn(settings, id));
      expect(off, row).toEqual([now[row]]);
      // Switched on again, only this row changes.
      const on = resolveNotificationSettings(
        applyNotificationSettingsUpdate(stored, pushUpdate(now[row], true)),
      );
      expect(rowPushOn(on, now[row]), row).toBe(true);
    }
    // Stored before votes, money, results and holders had switches: they follow the filings.
    const first = resolveNotificationSettings({ new_filing: { push: false } });
    expect(ROW_IDS.filter((id) => !rowPushOn(first, id))).toEqual([
      'offices',
      'money_votes',
      'results',
      'holders',
    ]);
  });

  it('the rows of news of offices are the types whose switch keeps the notice itself back', () => {
    const news = NOTIFICATION_ROWS.filter((row) =>
      ['offices', 'money_votes', 'results', 'holders'].includes(row.id),
    );
    // "Is this you?" asks the person: it is in the row for its push alone.
    expect(news.flatMap((row) => row.types).sort()).toEqual(
      [...OFFICE_NEWS_TYPES, 'claim_prompt'].sort(),
    );
    expect(pushUpdate('money_votes', false)).toEqual({
      items: [
        { type: 'new_money', push: false },
        { type: 'new_vote', push: false },
      ],
    });
    // Results and new holders have a switch each, and neither moves the other.
    expect(pushUpdate('results', false)).toEqual({
      items: [{ type: 'result_certified', push: false }],
    });
    expect(pushUpdate('holders', false)).toEqual({
      items: [{ type: 'holder_changed', push: false }],
    });
  });

  it('lists the rows in the order of the settings table', () => {
    expect(NOTIFICATION_ROWS.map((row) => row.id)).toEqual(ROW_IDS);
  });

  it('a row is on only when every type is on', () => {
    for (const row of ROW_IDS) {
      expect(rowPushOn(DEFAULTS, row)).toBe(true);
    }
    const moneyOff = withPush(DEFAULTS, 'new_money', false);
    expect(rowPushOn(moneyOff, 'money_votes')).toBe(false);
    for (const row of ROW_IDS.filter((id) => id !== 'money_votes')) {
      expect(rowPushOn(moneyOff, row)).toBe(true);
    }
    // What is stored of the feed switches nothing off.
    for (const row of ROW_IDS) {
      expect(rowPushOn(withPush(DEFAULTS, 'comment', false), row)).toBe(true);
    }
    expect(rowPushOn(withPush(DEFAULTS, 'report_outcome', false), 'account')).toBe(false);
  });

  it("a row's switch writes every type it covers", () => {
    const body = pushUpdate('offices', false);
    expect(body).toEqual({
      items: [
        { type: 'new_filing', push: false },
        { type: 'public_declaration', push: false },
        { type: 'claim_prompt', push: false },
        { type: 'new_registration', push: false },
      ],
    });
    expect(pushUpdate('followers', false)).toEqual({ items: [{ type: 'follow', push: false }] });
    expect(pushUpdate('help', false)).toEqual({
      items: [{ type: 'help_offer', push: false }],
    });
    for (const item of body.items ?? []) {
      expect(Object.keys(item)).not.toContain('email');
    }
    expect(pushUpdate('account', true).items?.map((item) => item.type)).toEqual([
      'claim_decision',
      'report_outcome',
      'account_notice',
    ]);
  });

  it('email rows write their one type', () => {
    expect(emailUpdate('account', true)).toEqual({
      items: [{ type: 'account_notice', email: true }],
    });
    expect(emailUpdate('deadline_reminder', true)).toEqual({
      items: [{ type: 'deadline_reminder', email: true }],
    });
    expect(emailUpdate('deadline_changed', false)).toEqual({
      items: [{ type: 'deadline_changed', email: false }],
    });
    // The defaults: the reminder email is opt-in; the changed and account emails are on.
    expect(rowEmailOn(DEFAULTS, 'deadline_reminder')).toBe(false);
    expect(rowEmailOn(DEFAULTS, 'deadline_changed')).toBe(true);
    expect(rowEmailOn(DEFAULTS, 'account')).toBe(true);
    expect(rowEmailOn(DEFAULTS, 'followers')).toBeNull();
  });

  it('only the three email rows send email, and only on a type with an email channel', () => {
    const emailRows = ROW_IDS.filter((row) => isEmailRow(row));
    expect(emailRows).toEqual(['deadline_reminder', 'deadline_changed', 'account']);
    const emailTypes: readonly string[] = EMAIL_CHANNEL_TYPES;
    for (const row of emailRows) {
      for (const item of emailUpdate(row, true).items ?? []) {
        expect(emailTypes).toContain(item.type);
      }
    }
  });
});
