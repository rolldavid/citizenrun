import type { NotificationSettings, SettableNotificationType } from '@citizenrun/shared';
import type { UpdateNotificationSettingsBody } from '@citizenrun/shared/api';

// SCR-settings-notifications: the rows of the settings table and the types each one writes.
export type NotificationRowId =
  | 'offices'
  | 'money_votes'
  | 'results'
  | 'holders'
  | 'deadline_reminder'
  | 'deadline_changed'
  | 'help'
  | 'messages'
  | 'followers'
  | 'account';

/** What the rows are gathered under, in the order of the screen. */
export type NotificationGroupId = 'races' | 'own_run' | 'chats' | 'account';

export type EmailRowId = 'deadline_reminder' | 'deadline_changed' | 'account';

type EmailType = 'deadline_reminder' | 'deadline_changed' | 'account_notice';

type NotificationRow = {
  id: NotificationRowId;
  types: readonly SettableNotificationType[];
  emailType: EmailType | null;
};

// Every settable type the app still tells of is in exactly one row; the five of the feed have none and
// keep what is stored of them. No row holds types that had two switches before, so one that was off is
// off. The account row's email switch writes account_notice only: E-ME-16 refuses `email` on
// claim_decision and report_outcome.
export const NOTIFICATION_ROWS: readonly NotificationRow[] = [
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
  { id: 'help', types: ['help_offer'], emailType: null },
  // Invitations to groups, and replies and news in a chat, follow this switch too.
  { id: 'messages', types: ['message'], emailType: null },
  { id: 'followers', types: ['follow'], emailType: null },
  {
    id: 'account',
    types: ['claim_decision', 'report_outcome', 'account_notice'],
    emailType: 'account_notice',
  },
];

/** The rows of the screen, group by group. */
export const NOTIFICATION_GROUPS: readonly {
  id: NotificationGroupId;
  rows: readonly NotificationRowId[];
}[] = [
  { id: 'races', rows: ['offices', 'money_votes', 'results', 'holders'] },
  { id: 'own_run', rows: ['deadline_reminder', 'deadline_changed', 'help'] },
  { id: 'chats', rows: ['messages'] },
  { id: 'account', rows: ['followers', 'account'] },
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
