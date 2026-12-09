import { z } from 'zod';
import {
  ElectionKindSchema,
  FieldMetaMapSchema,
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from './common.ts';
import { EMAIL } from './personal-data.ts';

/** The office levels a report deadline applies to (T-finance_report_deadlines). */
export const FinanceReportLevelSchema = z.enum(['federal', 'state', 'county', 'local']);
export type FinanceReportLevel = z.infer<typeof FinanceReportLevelSchema>;

/** Where a candidate files a report (finance_report_deadlines_filed_with_check). */
export const FinanceFiledWithSchema = z.enum(['fec', 'state_agency', 'local_filing_officer']);
export type FinanceFiledWith = z.infer<typeof FinanceFiledWithSchema>;

/** The rules module's id of a report rule. */
export const FinanceRuleIdSchema = z.string().regex(/^[a-z][a-z0-9_]{2,40}$/);

/** The parts of a report deadline's source key. */
export type FinanceReportKeyParts = {
  state: string;
  level: FinanceReportLevel;
  election_date: string | null;
  election_kind: string | null;
  rule_id: string;
  due_on: string;
};

/** `<ST>|<level>|<election date or 'cal'>|<election kind or 'none'>|<rule id>|<due_on>` (T-finance_report_deadlines). */
export function financeReportSourceKey(parts: FinanceReportKeyParts): string {
  return [
    parts.state,
    parts.level,
    parts.election_date ?? 'cal',
    parts.election_kind ?? 'none',
    parts.rule_id,
    parts.due_on,
  ].join('|');
}

/** An https URL with no email address in it (D-084). */
const ReportUrlSchema = SafeUrlSchema.refine((u) => !EMAIL.test(u), 'an email address in a URL');

/** One line of finance_report_deadlines.ndjson.gz (B-finance_report_deadlines): T-finance_report_deadlines without id and retired_at. */
export const BFinanceReportDeadlineSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    state: StateCodeSchema.refine((s) => s !== 'US', 'a federal row carries the office state'),
    level: FinanceReportLevelSchema,
    office_type_ids: z.array(RefIdSchema).min(1).max(50).nullable(), // null: every office of the level
    election_date: IsoDateSchema.nullable(), // null: a calendar report
    election_kind: ElectionKindSchema.nullable(),
    rule_id: FinanceRuleIdSchema,
    name: text(200),
    due_on: IsoDateSchema,
    period_start: IsoDateSchema.nullable(),
    period_end: IsoDateSchema.nullable(),
    filed_with: FinanceFiledWithSchema,
    agency_name: text(200).nullable(),
    citation: text(300),
    source_url: ReportUrlSchema,
    quote: text(2000).nullable(),
    calendar_source_url: ReportUrlSchema.nullable(),
    calendar_agrees: z.boolean().nullable(), // null: no calendar for the cycle; false: a conflict (D-944)
    checked_at: IsoInstantSchema,
    field_meta: FieldMetaMapSchema,
  })
  .refine(
    (r) => (r.election_date === null) === (r.election_kind === null),
    'election_date and election_kind are null together',
  ) // finance_report_deadlines_election_check
  .refine(
    (r) => r.period_start === null || r.period_end === null || r.period_start <= r.period_end,
    'period_start after period_end',
  )
  .refine(
    (r) => r.calendar_agrees === null || r.calendar_source_url !== null,
    'a calendar comparison names its calendar',
  )
  .refine(
    (r) => r.source_key === financeReportSourceKey(r),
    "source_key is <ST>|<level>|<election date or 'cal'>|<election kind or 'none'>|<rule id>|<due_on>",
  );
export type BFinanceReportDeadline = z.infer<typeof BFinanceReportDeadlineSchema>;
