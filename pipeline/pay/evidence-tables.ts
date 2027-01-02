// Loader and strict precedence resolver for verified official pay evidence tables under
// `data/pay/evidence/`.
//
// Invariants:
// - ZERO PII: refuses any row or metadata matching personal contact patterns (`looksPersonal`).
// - Strict exclusion of held/unverified rows (`held`, `body total, people unsure`) and proposed
//   hearing notices from displayable single-person pay.
// - Strict separation of board totals and board averages (`board_aggregate`): NEVER emitted as
//   single-person `pay_amount_cents` / `pay_annual_cents`.
// - Strict precedence order when resolving an office slug:
//     1. `exact` / `paid` (single-person actual, survey, filing-fee, or budgeted pay)
//     2. `unpaid_by_law` (`kind: 'none', amount_cents: 0`)
//     3. `maximum` (`pay_max_*`)
//     4. `minimum` / `base_by_law` (`pay_min_*`) — loaded LAST so real pay is NEVER dropped!
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SafeUrlSchema,
  SlugSchema,
  StateCodeSchema,
  looksPersonal,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { payDir } from './data-files.ts';

export const PAY_EVIDENCE_DIR = 'evidence';

export const PayEvidencePeriodSchema = z.enum(['year', 'month', 'meeting', 'day']);
export type PayEvidencePeriod = z.infer<typeof PayEvidencePeriodSchema>;

export const PayEvidenceFormSchema = z.enum([
  'exact',
  'paid',
  'unpaid_by_law',
  'maximum',
  'minimum',
  'base_by_law',
  'range',
  'body_total',
  'board_average',
]);
export type PayEvidenceForm = z.infer<typeof PayEvidenceFormSchema>;

export const PayEvidenceBasisSchema = z.enum([
  'reported_salary',
  'paid_wages',
  'budgeted_line_total',
  'filing_fee_schedule',
  'statutory_limit',
  'statutory_floor',
  'statutory_base',
  'statutory_unpaid',
  'board_budget_total',
  'board_average_paid',
]);
export type PayEvidenceBasis = z.infer<typeof PayEvidenceBasisSchema>;

const NoPiiText = (max: number) =>
  text(max).refine((value) => !looksPersonal(value), {
    message: 'evidence pay text must not contain personal contact data',
  });

export const PayEvidenceRowSchema = z
  .strictObject({
    slug: SlugSchema,
    state: StateCodeSchema,
    form: PayEvidenceFormSchema,
    amount_cents: z.int().min(0),
    max_amount_cents: z.int().min(0).optional(),
    period: PayEvidencePeriodSchema,
    year: z.int().min(2018).max(2035),
    annual_limit_cents: z.int().min(0).optional(),
    seats_counted: z.int().min(1).max(200).optional(),
    source_url: SafeUrlSchema.optional(),
    source: NoPiiText(300).optional(),
    covers: NoPiiText(400).optional(),
    note: NoPiiText(300).optional(),
  })
  .refine((row) => row.max_amount_cents === undefined || row.max_amount_cents >= row.amount_cents, {
    message: 'max_amount_cents cannot be below amount_cents',
  })
  .refine((row) => row.form !== 'unpaid_by_law' || row.amount_cents === 0, {
    message: 'unpaid_by_law row must have amount_cents 0',
  });
export type PayEvidenceRow = z.infer<typeof PayEvidenceRowSchema>;

export const PayEvidenceTableFileSchema = z.strictObject({
  schema_version: z.literal(1),
  table_id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u),
  basis: PayEvidenceBasisSchema,
  year: z.int().min(2018).max(2035),
  source: NoPiiText(300),
  source_url: SafeUrlSchema,
  covers: NoPiiText(400),
  rows: z.array(PayEvidenceRowSchema).max(10_000),
});
export type PayEvidenceTableFile = z.infer<typeof PayEvidenceTableFileSchema>;

/** Resolved single-person or board-aggregate pay evidence record with inherited table metadata. */
export type ResolvedPayEvidenceEntry = {
  readonly table_id: string;
  readonly basis: PayEvidenceBasis;
  readonly slug: string;
  readonly state: string;
  readonly form: PayEvidenceForm;
  readonly amount_cents: number;
  readonly max_amount_cents: number | null;
  readonly period: PayEvidencePeriod;
  readonly year: number;
  readonly annual_limit_cents: number | null;
  readonly seats_counted: number | null;
  readonly source: string;
  readonly source_url: string;
  readonly covers: string;
  readonly note: string | null;
};

/** True when a row represents a multi-seat board total or average (NEVER single-person pay). */
export function isBoardAggregateForm(form: PayEvidenceForm): boolean {
  return form === 'body_total' || form === 'board_average';
}

/** True when a row represents a concrete single-person pay amount (`exact` or `paid`). */
export function isSinglePersonPayForm(form: PayEvidenceForm): boolean {
  return form === 'exact' || form === 'paid';
}

/**
 * Precedence rank for single-person pay evidence (lower wins):
 * 1: exact / paid (real pay)
 * 2: unpaid_by_law
 * 3: maximum
 * 4: range
 * 5: minimum / base_by_law (floors loaded LAST)
 */
const EVIDENCE_FORM_PRECEDENCE: Readonly<Record<PayEvidenceForm, number>> = {
  paid: 1,
  exact: 1,
  unpaid_by_law: 2,
  maximum: 3,
  range: 4,
  base_by_law: 5,
  minimum: 5,
  body_total: 99,
  board_average: 99,
};

export type PayEvidenceIndex = {
  readonly tables: readonly PayEvidenceTableFile[];
  /** Single-person pay, limit, floor, or unpaid entries keyed by office slug (sorted by precedence). */
  readonly bySlug: ReadonlyMap<string, readonly ResolvedPayEvidenceEntry[]>;
  /** Strictly separated board total / board average entries (NEVER emitted as single-person pay). */
  readonly boardAggregatesBySlug: ReadonlyMap<string, readonly ResolvedPayEvidenceEntry[]>;
};

const EMPTY_INDEX: PayEvidenceIndex = Object.freeze({
  tables: [],
  bySlug: new Map(),
  boardAggregatesBySlug: new Map(),
});

let cachedDefaultIndex: PayEvidenceIndex | null = null;

/** Builds an indexed view of loaded pay evidence tables with strict precedence and board separation. */
export function indexPayEvidenceTables(tables: readonly PayEvidenceTableFile[]): PayEvidenceIndex {
  const bySlug = new Map<string, ResolvedPayEvidenceEntry[]>();
  const boardAggregatesBySlug = new Map<string, ResolvedPayEvidenceEntry[]>();

  for (const table of tables) {
    for (const row of table.rows) {
      const resolved: ResolvedPayEvidenceEntry = {
        table_id: table.table_id,
        basis: table.basis,
        slug: row.slug,
        state: row.state,
        form: row.form,
        amount_cents: row.amount_cents,
        max_amount_cents: row.max_amount_cents ?? null,
        period: row.period,
        year: row.year,
        annual_limit_cents: row.annual_limit_cents ?? null,
        seats_counted: row.seats_counted ?? null,
        source: row.source ?? table.source,
        source_url: row.source_url ?? table.source_url,
        covers: row.covers ?? table.covers,
        note: row.note ?? null,
      };
      const targetMap = isBoardAggregateForm(row.form) ? boardAggregatesBySlug : bySlug;
      const list = targetMap.get(row.slug);
      if (list === undefined) {
        targetMap.set(row.slug, [resolved]);
      } else {
        list.push(resolved);
      }
    }
  }

  for (const list of bySlug.values()) {
    list.sort(
      (a, b) =>
        EVIDENCE_FORM_PRECEDENCE[a.form] - EVIDENCE_FORM_PRECEDENCE[b.form] ||
        b.year - a.year ||
        a.table_id.localeCompare(b.table_id),
    );
  }
  for (const list of boardAggregatesBySlug.values()) {
    list.sort((a, b) => b.year - a.year || a.table_id.localeCompare(b.table_id));
  }

  return { tables, bySlug, boardAggregatesBySlug };
}

/** Loads and validates all verified pay evidence table JSON files under `data/pay/evidence/`. */
export function loadPayEvidenceTables(dir: string = dataDir()): PayEvidenceIndex {
  const defaultPath = dir === dataDir();
  if (defaultPath && cachedDefaultIndex !== null) {
    return cachedDefaultIndex;
  }
  const folder = join(payDir(dir), PAY_EVIDENCE_DIR);
  if (!existsSync(folder)) {
    return EMPTY_INDEX;
  }
  const files = readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .sort();
  if (files.length === 0) {
    return EMPTY_INDEX;
  }
  const tables: PayEvidenceTableFile[] = [];
  const seenTableIds = new Set<string>();
  for (const file of files) {
    const raw = readFileSync(join(folder, file), 'utf8');
    const parsed = PayEvidenceTableFileSchema.parse(JSON.parse(raw));
    if (seenTableIds.has(parsed.table_id)) {
      throw new Error(`Duplicate pay evidence table_id: ${parsed.table_id}`);
    }
    seenTableIds.add(parsed.table_id);
    tables.push(parsed);
  }
  const indexed = indexPayEvidenceTables(tables);
  if (defaultPath) {
    cachedDefaultIndex = indexed;
  }
  return indexed;
}

/** Filters a `PayEvidenceIndex` down to one state code for stage 4 expansion. */
export function payEvidenceForState(index: PayEvidenceIndex, state: string): PayEvidenceIndex {
  const st = state.toUpperCase();
  const bySlug = new Map<string, readonly ResolvedPayEvidenceEntry[]>();
  const boardAggregatesBySlug = new Map<string, readonly ResolvedPayEvidenceEntry[]>();
  for (const [slug, entries] of index.bySlug) {
    const matched = entries.filter((e) => e.state === st);
    if (matched.length > 0) bySlug.set(slug, matched);
  }
  for (const [slug, entries] of index.boardAggregatesBySlug) {
    const matched = entries.filter((e) => e.state === st);
    if (matched.length > 0) boardAggregatesBySlug.set(slug, matched);
  }
  return { tables: index.tables, bySlug, boardAggregatesBySlug };
}

/**
 * Selects the single-person pay, maximum, and minimum evidence entries for an office slug
 * respecting strict precedence (`exact`/`paid` > `unpaid_by_law` > `maximum` > `minimum`/`base`).
 * Board totals and averages are NEVER returned here.
 */
export function selectEvidenceForOfficeSlug(
  index: PayEvidenceIndex | undefined,
  slug: string,
): {
  readonly pay: ResolvedPayEvidenceEntry | null;
  readonly max: ResolvedPayEvidenceEntry | null;
  readonly min: ResolvedPayEvidenceEntry | null;
  readonly boardAggregate: ResolvedPayEvidenceEntry | null;
} {
  if (index === undefined) {
    return { pay: null, max: null, min: null, boardAggregate: null };
  }
  const entries = index.bySlug.get(slug) ?? [];
  const pay =
    entries.find((e) => e.form === 'paid' || e.form === 'exact') ??
    entries.find((e) => e.form === 'unpaid_by_law') ??
    null;
  const max = entries.find((e) => e.form === 'maximum') ?? null;
  const min = entries.find((e) => e.form === 'minimum' || e.form === 'base_by_law') ?? null;
  const boardAggregate = index.boardAggregatesBySlug.get(slug)?.[0] ?? null;
  return { pay, max, min, boardAggregate };
}

/** Builds a clean, source-attributed quote describing a pay evidence entry with year and basis. */
export function formatEvidenceQuote(entry: ResolvedPayEvidenceEntry): string {
  const dollars = entry.amount_cents / 100;
  const formatted =
    entry.amount_cents % 100 === 0
      ? `$${Math.floor(dollars).toLocaleString('en-US')}`
      : `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const label =
    entry.form === 'unpaid_by_law'
      ? 'no pay by law ($0)'
      : entry.form === 'body_total'
        ? `${formatted}/${entry.period} board total${entry.seats_counted !== null ? ` (${String(entry.seats_counted)} seats)` : ''}`
        : entry.form === 'board_average'
          ? `${formatted}/${entry.period} average paid per seat`
          : entry.form === 'maximum'
            ? `up to ${formatted}/${entry.period}`
            : entry.form === 'minimum'
              ? `at least ${formatted}/${entry.period} statutory minimum`
              : entry.form === 'base_by_law'
                ? `${formatted}/${entry.period} statutory base`
                : entry.form === 'paid'
                  ? `${formatted}/${entry.period} paid`
                  : `${formatted}/${entry.period}`;
  const parts = [`${entry.source} (${String(entry.year)}): ${label}`, entry.covers];
  if (entry.note !== null && entry.note !== '') {
    parts.push(entry.note);
  }
  return parts.join('; ').slice(0, 1900);
}
