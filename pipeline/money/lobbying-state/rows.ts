// The row of `state_lobbying_rows` as the state lobbying run writes it (B-state_lobbying_rows,
// T-state_lobbying_rows): the bundle's row schema, `person_key` and `entity_key` in place of the
// table's two ids, with the run's own check that a row's key names its state. The loader derives
// each row's id from its `source_key`, as for every money row.
import { looksPersonal } from '@citizenrun/shared';
import { BStateLobbyingRowSchema } from '@citizenrun/shared/kinds';
import type { z } from 'zod';

const RECORD_ID = /^[A-Za-z0-9._-]{1,80}$/;
const DATASET_ID = /^[a-z0-9-]+$/;

export const ROLE_TEXT_MAX = 200;
export const AMOUNT_TEXT_MAX = 300;
export const EMPLOYER_NAME_MAX = 200;
export const EMPLOYER_SPELLINGS_MAX = 20;

export const LOBBY_ROW_KINDS = [
  'employer_year',
  'official_employment',
  'official_benefit',
] as const;
export const LOBBY_BENEFIT_KINDS = [
  'employment',
  'entertainment',
  'gift',
  'travel',
  'other',
] as const;
export const LOBBY_CROSS_CHECKS = ['agrees', 'conflict', 'single_source'] as const;

/** One `state_lobbying_rows` line: BStateLobbyingRowSchema, and a key that names the row's state. */
export const StateLobbyingRowSchema = BStateLobbyingRowSchema.refine(
  (row) => row.source_key.startsWith(`lobby:${row.scope}:`),
  { message: 'source_key names another state' },
);
export type StateLobbyingRow = z.infer<typeof StateLobbyingRowSchema>;

/** `lobby:<ST>:<dataset id>:<record id>`. */
export function lobbySourceKey(p: { state: string; dataset: string; recordId: string }): string {
  if (!/^[A-Z]{2}$/.test(p.state) || !DATASET_ID.test(p.dataset) || !RECORD_ID.test(p.recordId)) {
    throw new RangeError('not a state lobbying source key');
  }
  return `lobby:${p.state}:${p.dataset}:${p.recordId}`;
}

/** True when `id` can be a record id of a source key. */
export function isLobbyRecordId(id: string): boolean {
  return RECORD_ID.test(id);
}

const PLAIN_AMOUNT = [/^\$?[0-9]{1,3}(,[0-9]{3})*(\.[0-9]{2})?$/, /^\$?[0-9]+(\.[0-9]{2})?$/];

/** A filed amount that is a plain dollar figure, in cents; null for words or any other form. */
export function plainAmountCents(amountText: string | null): number | null {
  if (amountText === null) {
    return null;
  }
  const value = amountText.trim();
  if (!PLAIN_AMOUNT.some((pattern) => pattern.test(value))) {
    return null;
  }
  const [whole = '', fraction = ''] = value.replace(/^\$/, '').replaceAll(',', '').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** The string fields of a row that match the personal-data patterns, by column name. */
export function personalFields(row: StateLobbyingRow): string[] {
  const out: string[] = [];
  const check = (name: string, value: string | null): void => {
    if (value !== null && looksPersonal(value)) out.push(name);
  };
  check('employer_display_name', row.employer_display_name);
  row.employer_names_as_filed.forEach((name) => {
    check('employer_names_as_filed', name);
  });
  check('official_role_text', row.official_role_text);
  check('amount_text', row.amount_text);
  return out;
}
