// The file formats stage 6 shares: the crawl's page index and units, and the extract output's
// notices and holders (PIPE-page-selection, PIPE-crawl-extract).
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';

export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

const Stage6HttpStatusSchema = z.preprocess(
  (value) =>
    typeof value === 'number' && Number.isInteger(value) && (value < 100 || value > 599)
      ? null
      : value,
  z.int().min(100).max(599).nullable(),
);

/** pipeline-state/pages/<ST>.ndjson.gz: one row per URL (PIPE-page-selection). */
export const PageIndexRowSchema = z.strictObject({
  url: SafeUrlSchema,
  host: z.string().regex(/^[a-z0-9.-]{1,253}$/),
  jurisdiction_key: SourceKeySchema,
  kind: z.enum(['html', 'pdf']),
  status: Stage6HttpStatusSchema,
  etag: z.string().max(500).nullable(),
  last_modified: z.string().max(100).nullable(),
  raw_sha256: Sha256.nullable(),
  text_sha256: Sha256.nullable(),
  fetched_at: IsoInstantSchema.nullable(),
  checked_at: IsoInstantSchema.nullable(),
  selected: z.boolean(),
  reason: z.string().min(1).max(100),
});

/** stage-out/s06-crawl/<ST>/units.ndjson.gz: one row per text unit of a selected page (stage-internal). */
export const UnitRowSchema = z.strictObject({
  unit_sha256: Sha256,
  page_text_sha256: Sha256,
  url: SafeUrlSchema,
  jurisdiction_key: SourceKeySchema,
  page_kind: z.enum(['site', 'notice', 'calendar', 'roster']),
  content: z.enum(['text', 'pdf']),
  part: z.int().min(1),
  parts: z.int().min(1),
});

export const S06_CRAWL_FILES = { units: 'units' } as const;

/** stage-out/s06-extract/<ST>/notices.ndjson.gz */
export const NoticeRowSchema = z.strictObject({
  ref_kind: z.enum(['contest', 'office']),
  ref_key: z.string().min(1).max(300),
  unit_sha256: Sha256,
  url: SafeUrlSchema,
  field: z.enum(['election_date', 'filing_opens', 'filing_closes', 'filing_closes_time']),
  value: z.string().max(10),
  // office refs: the same page's election_date finding for that ref, else null
  election_date: IsoDateSchema.nullable(),
  evidence_kind: z.enum(['notice', 'scanned']),
  quote: text(2000),
  checked_at: IsoInstantSchema,
});

/** stage-out/s06-extract/<ST>/holders.ndjson.gz */
export const HolderRowSchema = z.strictObject({
  office_key: SlugSchema,
  name: text(200),
  unit_sha256: Sha256,
  url: SafeUrlSchema,
  quote: text(2000),
  evidence_kind: z.enum(['page', 'scanned']),
  checked_at: IsoInstantSchema,
  // The extraction model that read this row; absent on rows written before the field existed.
  model: z.string().min(1).max(100).optional(),
  // The holder's seat and term end where the same page states them (`holder_seat`,
  // `holder_term_end`), each with the quote that names the holder; absent when not stated. The
  // term end is as written: `YYYY-MM-DD`, or `YYYY-MM` when the page gives no day.
  seat_label: text(60).optional(),
  seat_quote: text(2000).optional(),
  term_end: z
    .string()
    .regex(/^\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?$/)
    .optional(),
  term_end_quote: text(2000).optional(),
});

/**
 * stage-out/s06-extract/<ST>/candidates.ndjson.gz: one row per two-pass `candidate_name` value of a
 * current unit (7.2; read by the `<st>-notices` filing adapters). `page_title` is null: the page
 * index records no title. The quote is the grounded quote, or the name alone when the quote looks
 * personal (D-084).
 */
export const CandidateFindingRowSchema = z.strictObject({
  office_slug: SlugSchema,
  name: text(120),
  page_url: SafeUrlSchema,
  page_kind: UnitRowSchema.shape.page_kind,
  page_title: text(300).nullable(),
  quote: text(2000),
  evidence: z.literal('page_two_pass'),
  checked_at: IsoInstantSchema,
});

export const S06_EXTRACT_FILES = {
  facts: 'facts',
  notices: 'notices',
  holders: 'holders',
  candidates: 'candidates',
} as const;

export type PageIndexRow = z.infer<typeof PageIndexRowSchema>;
export type UnitRow = z.infer<typeof UnitRowSchema>;
export type NoticeRow = z.infer<typeof NoticeRowSchema>;
export type HolderRow = z.infer<typeof HolderRowSchema>;
export type CandidateFindingRow = z.infer<typeof CandidateFindingRowSchema>;
