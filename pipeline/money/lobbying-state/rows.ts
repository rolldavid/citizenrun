// The row of `state_lobbying_rows` as the state lobbying run writes it (B-state_lobbying_rows,
// T-state_lobbying_rows): the table's columns in snake case, `person_key` and `entity_key` in place
// of its two ids. The loader derives each row's id from its `source_key`, as for every money row.
// This module keeps its own copy of the row schema until the bundle's row schema is imported here.
import { SafeUrlSchema, SourceKeySchema, looksPersonal } from '@citizenrun/shared';
import { EntityKeySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';

const SOURCE_KEY = /^lobby:[A-Z]{2}:[a-z0-9-]+:[A-Za-z0-9._-]{1,80}$/;
const RECORD_ID = /^[A-Za-z0-9._-]{1,80}$/;
const DATASET_ID = /^[a-z0-9-]+$/;
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const IsoInstant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const Cents = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const noControl = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
};
const text = (max: number) => z.string().min(1).max(max).refine(noControl, 'control character');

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

/** One `state_lobbying_rows` line: every check of the table, mirrored. */
export const StateLobbyingRowSchema = z
  .strictObject({
    source_key: z.string().max(200).regex(SOURCE_KEY),
    scope: z.string().regex(/^[A-Z]{2}$/),
    kind: z.enum(LOBBY_ROW_KINDS),
    year: z.int().min(2000).max(2100),
    period_from: IsoDate.nullable(),
    period_to: IsoDate.nullable(),
    employer_display_name: text(EMPLOYER_NAME_MAX),
    employer_names_as_filed: z.array(text(EMPLOYER_NAME_MAX)).min(1).max(EMPLOYER_SPELLINGS_MAX),
    entity_key: EntityKeySchema.nullable(),
    person_key: SourceKeySchema.nullable(),
    official_role_text: text(ROLE_TEXT_MAX).nullable(),
    compensation_cents: Cents.nullable(),
    expenses_cents: Cents.nullable(),
    amount_cents: Cents.nullable(),
    amount_text: text(AMOUNT_TEXT_MAX).nullable(),
    benefit_kind: z.enum(LOBBY_BENEFIT_KINDS).nullable(),
    cross_check: z.enum(LOBBY_CROSS_CHECKS),
    cross_check_cents: Cents.nullable(),
    source_url: SafeUrlSchema,
    checked_at: IsoInstant,
  })
  .refine((row) => row.source_key.startsWith(`lobby:${row.scope}:`), {
    message: 'source_key names another state',
  })
  .refine((row) => (row.kind === 'employer_year') === (row.person_key === null), {
    message: 'person_key is set exactly for the official kinds',
  })
  .refine(
    (row) =>
      row.kind === 'employer_year'
        ? row.benefit_kind === null &&
          row.official_role_text === null &&
          row.amount_cents === null &&
          row.amount_text === null
        : row.benefit_kind !== null,
    { message: 'benefit and official fields belong to the official kinds' },
  )
  .refine(
    (row) =>
      row.cross_check === 'single_source'
        ? row.cross_check_cents === null
        : row.cross_check_cents !== null && row.kind === 'employer_year',
    { message: 'cross_check_cents is set exactly for an agreeing or conflicting employer year' },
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
