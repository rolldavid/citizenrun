import { z } from 'zod';
import {
  ElectionKindSchema,
  IsoDateSchema,
  PartySchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from './common.ts';
import { looksPersonal } from './personal-data.ts';

/** A candidacy status a filing can state: every status except won and lost, which only certified results set. */
export const CandidacyStatusFromFilingSchema = z.enum([
  'committee_registered',
  'filed',
  'qualified',
  'on_ballot',
  'advanced',
  'withdrawn',
  'disqualified',
]);
/** A candidacy status a filing can state. */
export type CandidacyStatusFromFiling = z.infer<typeof CandidacyStatusFromFilingSchema>;

/** The allow-listed row of D-084, the shape of unmatched_filings.raw: the only fields that leave an adapter's parser. */
export const AllowedFilingRowSchema = z.strictObject({
  name: text(200),
  first_name: text(100).nullable(),
  middle_name: text(100).nullable(),
  last_name: text(100).nullable(),
  suffix: text(20).nullable(),
  office_text: text(300),
  district_text: text(200).nullable(),
  jurisdiction_text: text(200).nullable(),
  party: PartySchema.nullable(),
  filed_on: IsoDateSchema.nullable(),
  status: CandidacyStatusFromFilingSchema,
  election_date: IsoDateSchema,
  source_url: SafeUrlSchema,
});
/** The allow-listed filing row (D-084); unknown fields are null. */
export type AllowedFilingRow = z.infer<typeof AllowedFilingRowSchema>;

/** One line of filings.ndjson.gz; source_key equals filing_key, and office_hint is derived by the adapter's contest map, so it sits outside raw (D-427). */
export const BFilingSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    filing_key: SourceKeySchema,
    source: SlugSchema, // adapter id, e.g. 'nc-sbe', 'fec'
    state: StateCodeSchema,
    election_kind: ElectionKindSchema,
    office_hint: SlugSchema.nullable(), // null when the contest map could not resolve an office
    raw: AllowedFilingRowSchema,
  })
  .refine((r) => r.source_key === r.filing_key, 'source_key must equal filing_key');
/** One filings row of a bundle. */
export type BFiling = z.infer<typeof BFilingSchema>;

function anyStringLooksPersonal(value: unknown): boolean {
  if (typeof value === 'string') {
    return looksPersonal(value);
  }
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.some(anyStringLooksPersonal);
  }
  if (value !== null && typeof value === 'object') {
    const values: unknown[] = Object.values(value);
    return values.some(anyStringLooksPersonal);
  }
  return false;
}

/** True when any string value of the row, `raw` included, matches a personal-data pattern of `personal-data.ts` (D-084); keys are not scanned. */
export function filingRowLooksPersonal(row: BFiling): boolean {
  return anyStringLooksPersonal(row);
}
