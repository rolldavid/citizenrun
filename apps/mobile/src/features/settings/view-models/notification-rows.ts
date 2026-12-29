import type { NotificationSettings, SettableNotificationType } from '@citizenrun/shared';
import type { UpdateNotificationSettingsBody } from '@citizenrun/shared/api';

// SCR-settings-notifications: the rows of the settings table and the types each one writes.
export type NotificationRowId =
  | 'social'
  | 'tags_help'
  | 'messages'
  | 'offices'
  | 'money_votes'
  | 'results'
  | 'holders'
  | 'deadline_reminder'
  | 'deadline_changed'
  | 'account';

export type EmailRowId = 'deadline_reminder' | 'deadline_changed' | 'account';

type EmailType = 'deadline_reminder' | 'deadline_changed' | 'account_notice';

type NotificationRow = {
  id: NotificationRowId;
  types: readonly SettableNotificationType[];
  emailType: EmailType | null;
};

// Every settable type is in exactly one row, except those about posts: they are no longer sent, and
// a person's saved choice for them stays as it is. The account row's email switch writes account_notice only:
// E-ME-16 refuses `email` on claim_decision and report_outcome.
export const NOTIFICATION_ROWS: readonly NotificationRow[] = [
  { id: 'social', types: ['follow'], emailType: null },
  { id: 'tags_help', types: ['help_offer'], emailType: null },
  { id: 'messages', types: ['message'], emailType: null },
  {
    id: 'offices',
    types: ['new_filing', 'public_declaration', 'claim_prompt', 'new_registration'],
    emailType: null,
  },
  { id: 'money_votes', types: ['new_money', 'new_vote'], emailType: null },
  { id: 'results', types: ['result_certified'], emailType: null },
  { id: 'holders', types: ['holder_changed'], emailType: null },
  { id: 'deadline_reminder', types: ['deadline_reminder'], emailType: 'deadline_reminder' },
  { id: 'deadline_changed', types: ['deadline_changed'], emailType: 'deadline_changed' },
  {
    id: 'account',
    types: ['claim_decision', 'report_outcome', 'account_notice'],
    emailType: 'account_notice',
  },
];

function rowOf(id: NotificationRowId): NotificationRow {
  const row = NOTIFICATION_ROWS.find((candidate) => candidate.id === id);
  if (row === undefined) throw new Error(`unknown notification row ${id}`);
  return row;
}

/** A row's push switch is on when every type it covers is on. */
export function rowPushOn(settings: NotificationSettings, row: NotificationRowId): boolean {
  const { types } = rowOf(row);
  return types.every((type) => settings.items.find((item) => item.type === type)?.push ?? false);
}

/** The email switch of the row's email type; null for a row without one. */
export function rowEmailOn(settings: NotificationSettings, row: NotificationRowId): boolean | null {
  const { emailType } = rowOf(row);
  if (emailType === null) return null;
  return settings.items.find((item) => item.type === emailType)?.email ?? null;
}

/** One item per covered type, push only. */
export function pushUpdate(row: NotificationRowId, on: boolean): UpdateNotificationSettingsBody {
  return { items: rowOf(row).types.map((type) => ({ type, push: on })) };
}

/** The row's one email type, email only. */
export function emailUpdate(row: EmailRowId, on: boolean): UpdateNotificationSettingsBody {
  const { emailType } = rowOf(row);
  return emailType === null ? { items: [] } : { items: [{ type: emailType, email: on }] };
}

export function isEmailRow(row: NotificationRowId): row is EmailRowId {
  return rowOf(row).emailType !== null;
}
