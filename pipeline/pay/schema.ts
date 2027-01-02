// The two rows the pay stage writes (PIPE-pay): a register's pay of one unit and office, and a
// statute pay file entry with the grounding of each cited part. Neither names a person (D-084).
import { InstantSchema, RefIdSchema, SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { PayStageSchema } from './authority-rules.ts';
import { SERVICE_PARTS } from './service-schedule.ts';
import { StatutePayEntrySchema, type StatutePayEntry } from './data-files.ts';

export { PayStageSchema };
export type { PayStage } from './authority-rules.ts';

/** The pay of one register, year, unit and mapped office (PIPE-pay step 4). */
export const PayRegisterRowSchema = z.strictObject({
  register: z.string(),
  year: z.int().min(2000).max(2100),
  jurisdiction_key: z.string().regex(/^(?:census:\d{6}|state:[A-Z]{2})$/),
  office_type_id: RefIdSchema,
  title_contains: text(120).nullable(),
  position: text(200),
  rows_reported: z.int().min(1),
  pay: z
    .strictObject({
      kind: z.enum(['salary', 'stipend', 'per_meeting']),
      amount_cents: z.int().min(0),
      period: z.enum(['year', 'month', 'meeting', 'day']),
    })
    .refine((rate) => rate.period !== 'day' || (rate.kind === 'stipend' && rate.amount_cents > 0))
    .nullable(),
  benefits: z.strictObject({ health: z.boolean(), retirement: z.boolean() }).nullable(),
  /** Decision stage (`proposed`, `decided`, `paid`); `proposed` rows are never displayed as pay. */
  pay_stage: PayStageSchema.optional(),
  source_url: SafeUrlSchema,
  quote: text(2000),
  checked_at: InstantSchema,
});
export type PayRegisterRow = z.infer<typeof PayRegisterRowSchema>;

/** The cited parts of a statute pay entry, each grounded on its own (PIPE-pay step 5). */
export const STATUTE_PARTS = [
  'pay',
  'pay_max',
  'pay_min',
  'service_basis',
  ...SERVICE_PARTS,
  'benefits.health',
  'benefits.retirement',
  'full_time',
  'hours_per_week',
] as const;
export type StatutePart = (typeof STATUTE_PARTS)[number];

export type CitedPart = { readonly source_url: string; readonly quote: string };

/** The cited parts of an entry, each with its page and quote. */
export function citedParts(entry: StatutePayEntry): [StatutePart, CitedPart][] {
  const parts: [StatutePart, CitedPart | null][] = [
    ['pay', entry.pay],
    ['service_basis', entry.service_basis ?? null],
    ['pay_max', entry.pay_max],
    ['pay_min', entry.pay_min ?? null],
    ['benefits.health', entry.benefits?.health ?? null],
    ['benefits.retirement', entry.benefits?.retirement ?? null],
    ['full_time', entry.full_time],
    ['hours_per_week', entry.hours_per_week],
  ];
  if (entry.service_schedule) {
    for (const name of SERVICE_PARTS) {
      const basis = entry.service_schedule[name];
      if (basis)
        parts.push([name, { source_url: entry.service_schedule.source_url, quote: basis.quote }]);
    }
  }
  return parts.flatMap(([part, node]) =>
    node === null ? [] : [[part, node] as [StatutePart, CitedPart]],
  );
}

export const StatuteMarkSchema = z.strictObject({
  grounded: z.boolean(),
  checked_at: InstantSchema,
  reason: z.enum(['grounded', 'carried', 'ungrounded', 'unreachable']),
});
export type StatuteMark = z.infer<typeof StatuteMarkSchema>;

/**
 * A statute pay entry of one state with a mark for each part it cites. The record is partial: an
 * entry that cites no maximum has no `pay_max` mark.
 */
export const StatutePayRowSchema = StatutePayEntrySchema.safeExtend({
  state: z.string().regex(/^[A-Z]{2}$/),
  grounded: z.partialRecord(z.enum(STATUTE_PARTS), StatuteMarkSchema),
});
export type StatutePayRow = z.infer<typeof StatutePayRowSchema>;

/** A statute page's validators and the hash of its extracted text at its last read (D-945). */
export const StatutePageRowSchema = z.strictObject({
  url: SafeUrlSchema,
  etag: z.string().max(500).nullable(),
  last_modified: z.string().max(100).nullable(),
  text_sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  checked_at: InstantSchema,
});
export type StatutePageRow = z.infer<typeof StatutePageRowSchema>;

/** The files of `stage-out/s03-pay/<ST>/` by their `writeRows` names (PIPE-pay step 6). */
export const PAY_FILES = Object.freeze({
  register: 'register_pay',
  statute: 'statute_pay',
  pages: 'statute_pages',
  coverage: 'coverage',
});
