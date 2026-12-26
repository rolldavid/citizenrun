import {
  EMAIL_CHANNEL_TYPES,
  OFFICE_NEWS_TYPES,
  SettableNotificationTypeSchema,
  resolveNotificationSettings,
} from '@citizenrun/shared';
import type { NotificationSettings } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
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
  'social',
  'tags_help',
  'messages',
  'offices',
  'money_votes',
  'results',
  'holders',
  'deadline_reminder',
  'deadline_changed',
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
  it('covers every settable type once', () => {
    const covered = NOTIFICATION_ROWS.flatMap((row) => row.types);
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...SettableNotificationTypeSchema.options].sort());
    expect(covered).toHaveLength(21);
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
    const commentOff = withPush(DEFAULTS, 'comment', false);
    expect(rowPushOn(commentOff, 'social')).toBe(false);
    for (const row of ROW_IDS.filter((id) => id !== 'social')) {
      expect(rowPushOn(commentOff, row)).toBe(true);
    }
    expect(rowPushOn(withPush(DEFAULTS, 'report_outcome', false), 'account')).toBe(false);
  });

  it("a row's switch writes every type it covers", () => {
    const body = pushUpdate('social', false);
    expect(body).toEqual({
      items: [
        { type: 'like', push: false },
        { type: 'comment', push: false },
        { type: 'reply', push: false },
        { type: 'repost', push: false },
        { type: 'follow', push: false },
      ],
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
    expect(rowEmailOn(DEFAULTS, 'social')).toBeNull();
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
