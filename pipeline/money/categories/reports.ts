// PIPE-money-categories: the run reports of `money-categories --build` (D-946, D-944), written into
// the stage output for the bundle writer to copy to `reports/funding/<version>/categories/`. They
// carry cents, shares in basis points and counts of texts, rows and lines; never a contributor
// count, a capped bound, a name, an employer, an occupation or any text the classifier read.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { shareBp } from '@citizenrun/shared/funding';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { CACHE_NONE, CACHE_UNGROUNDED } from './cache.ts';
import type { CategoryCacheEntry } from './cache.ts';
import { GiftFiguresSchema } from './gift-figures.ts';
import type { GiftFigures } from './gift-figures.ts';
import type { CategoryQueueEntry } from './queue.ts';

/** The report files of the build's stage output. */
export const CATEGORY_REPORT_FILES = {
  split: 'split.json',
  agreement: 'queue-category-agreement.json',
  model: 'model.json',
  unknown: 'unknown.json',
} as const;

const Cents = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const Count = z.int().min(0);
const Bp = z.int().min(0).max(10_000);
const Cycle = z.int().min(1976).max(2100);
const Version = z.string().regex(/^[A-Za-z0-9.-]{1,40}$/);
const Scope = z.string().regex(/^(federal|[A-Z]{2})$/);

// --- split.json ---

const MethodCentsSchema = z.strictObject({
  rule: Cents,
  model: Cents,
  review: Cents,
  filed_code: Cents,
  not_classified: Cents,
});
const MethodBpSchema = z.strictObject({
  rule: Bp,
  model: Bp,
  review: Bp,
  filed_code: Bp,
  not_classified: Bp,
});
const KindCentsSchema = z.strictObject({
  industry: Cents,
  interest_group: Cents,
  status: Cents,
  not_classified: Cents,
});
const KindBpSchema = z.strictObject({
  industry: Bp,
  interest_group: Bp,
  status: Bp,
  not_classified: Bp,
});

export const SplitEntrySchema = z.strictObject({
  scope: Scope,
  cycle: Cycle,
  givers: z.enum(['individuals', 'committees']),
  base_cents: Cents,
  methods_cents: MethodCentsSchema,
  methods_bp: MethodBpSchema,
  kinds_cents: KindCentsSchema,
  kinds_bp: KindBpSchema,
});
export type SplitEntry = z.infer<typeof SplitEntrySchema>;

/** `split.json`: per scope, cycle and giver kind, cents and shares by method and by kind of category. */
export const SplitReportSchema = z.strictObject({
  version: z.literal(1),
  scheme_version: Version,
  entries: z.array(SplitEntrySchema).max(200),
});
export type SplitReport = z.infer<typeof SplitReportSchema>;

export type MethodCentsInput = z.infer<typeof MethodCentsSchema>;
export type KindCentsInput = z.infer<typeof KindCentsSchema>;

/** One split entry from cents by method and by kind (each clamped at zero), with shares of the base. */
export function splitEntry(input: {
  readonly scope: string;
  readonly cycle: number;
  readonly givers: 'individuals' | 'committees';
  readonly methods: MethodCentsInput;
  readonly kinds: KindCentsInput;
}): SplitEntry {
  const clamp = <T extends Record<string, number>>(cents: T): T =>
    Object.fromEntries(Object.entries(cents).map(([k, v]) => [k, Math.max(0, v)])) as T;
  const methods = clamp(input.methods);
  const kinds = clamp(input.kinds);
  const base = Object.values(methods).reduce((sum, cents) => sum + cents, 0);
  const kindBase = Object.values(kinds).reduce((sum, cents) => sum + cents, 0);
  const bpOf = <T extends Record<string, number>>(cents: T, of: number): T =>
    Object.fromEntries(
      Object.entries(cents).map(([k, v]) => [k, Math.min(10_000, shareBp(v, of))]),
    ) as T;
  return {
    scope: input.scope,
    cycle: input.cycle,
    givers: input.givers,
    base_cents: base,
    methods_cents: methods,
    methods_bp: bpOf(methods, base),
    kinds_cents: kinds,
    kinds_bp: bpOf(kinds, kindBase),
  };
}

// --- queue-category-agreement.json ---

export const AgreementConflictSchema = z.strictObject({
  source_key: z.string().min(1).max(600),
  person_key: z.string().min(1).max(300),
  cycle: Cycle,
  base_cents: Cents,
  second_source_cents: Cents,
  /** |base - second| as a share of the second figure, in basis points (may pass 10,000). */
  difference_bp: Count,
});
export type AgreementConflict = z.infer<typeof AgreementConflictSchema>;

/** `queue-category-agreement.json`: every breakdown whose base conflicts with the summary (D-944). */
export const AgreementQueueSchema = z.strictObject({
  version: z.literal(1),
  conflicts: z.array(AgreementConflictSchema),
});
export type AgreementQueue = z.infer<typeof AgreementQueueSchema>;

export function agreementConflict(input: {
  readonly sourceKey: string;
  readonly personKey: string;
  readonly cycle: number;
  readonly baseCents: number;
  readonly secondSourceCents: number;
}): AgreementConflict {
  const difference = Math.abs(input.baseCents - input.secondSourceCents);
  return {
    source_key: input.sourceKey,
    person_key: input.personKey,
    cycle: input.cycle,
    base_cents: input.baseCents,
    second_source_cents: input.secondSourceCents,
    difference_bp: shareBp(difference, Math.max(input.secondSourceCents, 1)),
  };
}

// --- model.json ---

const FieldCountsSchema = z.strictObject({
  employer: Count,
  occupation: Count,
  organisation: Count,
});

/** `model.json`: the model step's texts, counted; never a text and never a contributor count. */
export const ModelReportSchema = z.strictObject({
  version: z.literal(1),
  scheme_version: Version,
  prompt_version: Version,
  queue: z.strictObject({
    texts: Count,
    waiting: Count,
    submitted: Count,
    retrying: Count,
    by_field: FieldCountsSchema,
  }),
  cache: z.strictObject({
    /** Entries of the current scheme and prompt versions. */
    texts: Count,
    grounded: Count,
    none: Count,
    ungrounded: Count,
    by_field: FieldCountsSchema,
    /** Entries of an earlier scheme or prompt version, which no lookup reads. */
    other_versions: Count,
  }),
});
export type ModelReport = z.infer<typeof ModelReportSchema>;

export function modelReport(input: {
  readonly schemeVersion: string;
  readonly promptVersion: string;
  readonly queue: readonly CategoryQueueEntry[];
  readonly cache: Iterable<CategoryCacheEntry>;
}): ModelReport {
  const fields = () => ({ employer: 0, occupation: 0, organisation: 0 });
  const queue = { texts: 0, waiting: 0, submitted: 0, retrying: 0, by_field: fields() };
  for (const entry of input.queue) {
    queue.texts += 1;
    if (entry.batch_id === null) queue.waiting += 1;
    else queue.submitted += 1;
    if (entry.attempt === 2) queue.retrying += 1;
    queue.by_field[entry.field] += 1;
  }
  const cache = {
    texts: 0,
    grounded: 0,
    none: 0,
    ungrounded: 0,
    by_field: fields(),
    other_versions: 0,
  };
  for (const entry of input.cache) {
    if (
      entry.scheme_version !== input.schemeVersion ||
      entry.prompt_version !== input.promptVersion
    ) {
      cache.other_versions += 1;
      continue;
    }
    cache.texts += 1;
    cache.by_field[entry.field] += 1;
    if (entry.code === CACHE_NONE) cache.none += 1;
    else if (entry.code === CACHE_UNGROUNDED) cache.ungrounded += 1;
    else cache.grounded += 1;
  }
  return {
    version: 1,
    scheme_version: input.schemeVersion,
    prompt_version: input.promptVersion,
    queue,
    cache,
  };
}

// --- The bulk pass's counts, kept between commands ---

const BULK_REPORT_PREFIX = 'pipeline-state/funding/categories/bulk-';

/** `pipeline-state/funding/categories/bulk-<cycle>.json`: the last bulk pass's row counts; not private. */
export function categoryBulkReportKey(cycle: number): string {
  Cycle.parse(cycle);
  return `${BULK_REPORT_PREFIX}${String(cycle)}.json`;
}

export const BulkReportSchema = z.strictObject({
  version: z.literal(1),
  cycle: Cycle,
  edition: IsoDateSchema,
  streamed_at: IsoInstantSchema,
  kept_rows: Count,
  kept_cents: Cents,
  unknown_rows: Count,
  unknown_cents: Cents,
  excluded_rows: Count,
});
export type BulkReport = z.infer<typeof BulkReportSchema>;

export async function writeBulkReport(bucket: DataBucket, report: BulkReport): Promise<void> {
  await bucket.putJson(categoryBulkReportKey(report.cycle), report, BulkReportSchema);
}

export async function readBulkReport(
  bucket: DataBucket,
  cycle: number,
): Promise<BulkReport | null> {
  return bucket.getJson(categoryBulkReportKey(cycle), BulkReportSchema);
}

// --- The bulk pass's federal gift figures, kept between commands ---

const BULK_GIFT_FIGURES_PREFIX = 'pipeline-state/funding/categories/gift-figures-';

/** `gift_figures.json`: per-person-cycle federal gift figures keyed by `money_person_cycles.source_key`. */
export const GiftFiguresFileSchema: z.ZodType<Record<string, GiftFigures>> = z.record(
  z.string(),
  GiftFiguresSchema,
);

/** `pipeline-state/funding/categories/gift-figures-<cycle>.json`: the last bulk pass's federal gift figures. */
export function categoryBulkGiftFiguresKey(cycle: number): string {
  Cycle.parse(cycle);
  return `${BULK_GIFT_FIGURES_PREFIX}${String(cycle)}.json`;
}

export const BulkGiftFiguresSchema = z.strictObject({
  version: z.literal(1),
  cycle: Cycle,
  edition: IsoDateSchema,
  streamed_at: IsoInstantSchema,
  figures: GiftFiguresFileSchema,
});
export type BulkGiftFigures = z.infer<typeof BulkGiftFiguresSchema>;

export async function writeBulkGiftFigures(
  bucket: DataBucket,
  report: BulkGiftFigures,
): Promise<void> {
  await bucket.putJson(categoryBulkGiftFiguresKey(report.cycle), report, BulkGiftFiguresSchema);
}

export async function readBulkGiftFigures(
  bucket: DataBucket,
  cycle: number,
): Promise<BulkGiftFigures | null> {
  return bucket.getJson(categoryBulkGiftFiguresKey(cycle), BulkGiftFiguresSchema);
}

// --- unknown.json ---

/**
 * `unknown.json`: per cycle, the rows and cents of transaction types the rules file does not list,
 * as the last bulk pass counted them (a pass above 0.1% of cents fails and writes none).
 */
export const UnknownReportSchema = z.strictObject({
  version: z.literal(1),
  cycles: z.array(
    z.strictObject({
      cycle: Cycle,
      edition: IsoDateSchema,
      unknown_rows: Count,
      unknown_cents: Cents,
      unknown_bp: Bp,
      kept_rows: Count,
      kept_cents: Cents,
    }),
  ),
});
export type UnknownReport = z.infer<typeof UnknownReportSchema>;

export function unknownReport(reports: readonly BulkReport[]): UnknownReport {
  return {
    version: 1,
    cycles: [...reports]
      .sort((a, b) => a.cycle - b.cycle)
      .map((report) => ({
        cycle: report.cycle,
        edition: report.edition,
        unknown_rows: report.unknown_rows,
        unknown_cents: report.unknown_cents,
        unknown_bp: Math.min(
          10_000,
          shareBp(report.unknown_cents, report.unknown_cents + report.kept_cents),
        ),
        kept_rows: report.kept_rows,
        kept_cents: report.kept_cents,
      })),
  };
}
