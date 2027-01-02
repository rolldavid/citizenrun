// Cited election cycles of single offices (D-1016 A2). `data/local-cycles/<st>.yaml` gives, for one
// seat a county or body election page settles, the years it is elected, with the page and its
// quote. `local-cycles --check` grounds each quote against its page fetched through the fetcher
// (PIPE-grounding) and records the marks at `pipeline-state/local-cycles/checked/<ST>.json`; stage
// 4 uses a row only when its quote is grounded, and merges it with the result-derived cycles: a
// results-derived cycle wins when both exist and agree, and when they disagree neither is used and
// both are listed in the stage's conflicts report (D-944).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOfficeSchema,
  FieldMetaRowSchema,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
  kebab,
} from '@citizenrun/shared';
import type { BOffice, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketKeyError } from '../../lib/bucket.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { DataFileError, parseYamlWith } from '../../lib/yaml.ts';
import {
  loadFlCityVoteDays,
  readFlLocalElectionCalendar,
} from '../../sources/fl-local-election-calendar.ts';
import type { FlLocalCalendarReadResult } from '../../sources/fl-local-election-calendar.ts';
import { quoteSha256 } from '../../templates/checked.ts';
import { QUOTE_REASONS, groundCited } from '../../templates/ground.ts';
import type { GroundedMark, PreviousMarks } from '../../templates/ground.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import type { HeldCycle } from './derived-cycle.ts';

const STATE = /^[A-Z]{2}$/;

export const LocalCycleSecondKindSchema = z.enum([
  'general',
  'general_runoff',
  'primary_runoff',
  'primary',
]);
export type LocalCycleSecondKind = z.infer<typeof LocalCycleSecondKindSchema>;

/** One cited cycle: the seat, the years `first + k × every` it is elected in, and the page. */
export const LocalCycleRowSchema = z
  .strictObject({
    state: StateCodeSchema,
    unit_key: SourceKeySchema, // the jurisdiction's source key, `census:<PID6>`
    office_type_id: RefIdSchema,
    /** Optional template entry key disambiguating multiple offices of the same type and seat in one unit. */
    template_key: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .optional(),
    seat_label: z.string().min(1).max(120).nullable(), // the template's district label; null: the at-large office
    first: z.int().min(1789).max(2200),
    every: z.int().min(1).max(15),
    source_url: SafeUrlSchema,
    quote: z.string().min(1).max(2000),
    read_on: IsoDateSchema,
    /** Optional exact published vote day for charter municipalities whose dates come from an official calendar. */
    election_date: IsoDateSchema.optional(),
    /** Optional election status (`cancelled` rows record a published cancellation without emitting an active vote). */
    status: z.enum(['held', 'cancelled']).optional(),
    /** Optional statutory or charter citation backing the published schedule. */
    citation: z.string().min(1).max(300).optional(),
    /** Optional number of seats up in the next vote for a multi-seat board that votes in parts. */
    seats_up: z.int().min(1).max(1000).optional(),
    /** Optional second-round / runoff date paired with `election_date`. */
    second_date: IsoDateSchema.optional(),
    /** Optional election kind of `second_date` (e.g. `general_runoff`). */
    second_kind: LocalCycleSecondKindSchema.optional(),
  })
  .refine(
    (row) => (row.second_date === undefined) === (row.second_kind === undefined),
    'second_date and second_kind must either both be set or both be omitted',
  )
  .refine(
    (row) =>
      row.second_date === undefined ||
      (row.election_date !== undefined && row.second_date > row.election_date),
    'second_date requires an earlier election_date',
  );
export type LocalCycleRow = z.infer<typeof LocalCycleRowSchema>;

export const LocalCyclesFileSchema = z.array(LocalCycleRowSchema).max(20000);

/** `data/local-cycles/<st>.yaml`. */
export function localCyclesPath(state: string, dir: string = dataDir()): string {
  if (!STATE.test(state)) {
    throw new RangeError('not a valid state code');
  }
  return join(dir, 'local-cycles', `${state.toLowerCase()}.yaml`);
}

/** The seat a row names: unit, office type, the kebab of its label (empty: at large), and optional template key. */
export function localCycleKey(
  row: Pick<LocalCycleRow, 'unit_key' | 'office_type_id' | 'seat_label' | 'template_key'>,
): string {
  const base = [
    row.unit_key,
    row.office_type_id,
    row.seat_label === null ? '' : kebab(row.seat_label),
  ].join('|');
  return row.template_key === undefined ? base : `${base}|${row.template_key}`;
}

/**
 * The kebab label of a by-district office's seat, the last part of its ward or parent-fallback
 * district key (PIPE-expand step 2); null for an office on its unit's own district (including
 * whole-unit `parent_fallback:<unit>:all` keys).
 */
export function seatKeyOf(ref: Pick<OfficeRefRow, 'district_key'>): string | null {
  const key = ref.district_key;
  if (!key.startsWith('ward:') && !key.startsWith('parent_fallback:')) {
    return null;
  }
  const label = key.slice(key.lastIndexOf(':') + 1);
  if (key.startsWith('parent_fallback:') && label === 'all') {
    return null;
  }
  return label;
}

/**
 * The state's rows, validated: none when the file does not exist. Throws DataFileError naming
 * each problem's path and line, never a value: an invalid row, a row of another state, or a
 * second row for the same seat.
 */
export function parseLocalCycles(text: string, state: string, label: string): LocalCycleRow[] {
  const rows = parseYamlWith(text, label, LocalCyclesFileSchema);
  const problems: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if (row.state !== state) {
      problems.push(`${label}: [${String(index)}].state: not the file's state`);
    }
    const key = localCycleKey(row);
    if (seen.has(key)) {
      problems.push(`${label}: [${String(index)}]: a second row for the same seat`);
    }
    seen.add(key);
  });
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return rows;
}

/** The rows of `data/local-cycles/<st>.yaml`; none when the state has no file. */
export async function readLocalCycles(
  state: string,
  dir: string = dataDir(),
): Promise<readonly LocalCycleRow[]> {
  const path = localCyclesPath(state, dir);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return parseLocalCycles(text, state, `data/local-cycles/${state.toLowerCase()}.yaml`);
}

/** `pipeline-state/local-cycles/checked/<ST>.json` (PIPE-bucket-layout, beside the template checks). */
export function localCycleChecksKey(state: string): string {
  if (!STATE.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/local-cycles/checked/${state}.json`;
}

/** One row's last grounding: its page, its quote's hash and the mark. */
export const LocalCycleCheckSchema = z.strictObject({
  source_url: SafeUrlSchema,
  quote_sha256: Hex64Schema,
  grounded: z.boolean(),
  reason: z.enum(QUOTE_REASONS),
  checked_at: IsoInstantSchema.nullable(),
  text_sha256: Hex64Schema.nullable(),
});
export type LocalCycleCheck = z.infer<typeof LocalCycleCheckSchema>;

export const LocalCycleChecksFileSchema = z.strictObject({
  schema_version: z.literal(1),
  state: StateCodeSchema,
  written_at: IsoInstantSchema,
  rows: z.record(z.string().min(1).max(800), LocalCycleCheckSchema), // keyed by localCycleKey
});
export type LocalCycleChecksFile = z.infer<typeof LocalCycleChecksFileSchema>;

/** The state's grounding file, or null when there is none or it cannot be read. */
export async function readLocalCycleChecks(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
): Promise<LocalCycleChecksFile | null> {
  const file = await ctx.bucket.readIndexFile(
    localCycleChecksKey(state),
    LocalCycleChecksFileSchema,
  );
  return file !== null && file.state === state ? file : null;
}

/** The recorded check of `row`: same page and same quote, else null. */
function checkOfRow(
  checks: LocalCycleChecksFile | null,
  row: LocalCycleRow,
): LocalCycleCheck | null {
  const entry = checks?.rows[localCycleKey(row)];
  if (entry === undefined) {
    return null;
  }
  return entry.source_url === row.source_url && entry.quote_sha256 === quoteSha256(row.quote)
    ? entry
    : null;
}

export type LocalCyclesCheckResult = {
  readonly file: LocalCycleChecksFile;
  readonly rows: number;
  readonly grounded: number;
  /** Rows whose page was read and does not hold the quote, or holds no text: the file is wrong. */
  readonly failed: readonly { readonly key: string; readonly reason: string }[];
  /** Rows whose page could not be fetched (refused, challenged, an error): not checked this run. */
  readonly unchecked: readonly { readonly key: string; readonly reason: string }[];
};

/** Reasons a page was read and its quote still not grounded. */
const READ_REASONS: ReadonlySet<string> = new Set([
  'not_found',
  'unsupported_type',
  'no_text_layer',
  'pdf_unreadable',
]);

/**
 * `local-cycles --check` for one state: each row's quote grounded against its page fetched through
 * the fetcher (PIPE-grounding's tight or skeleton key, as the template quotes are), one page
 * fetch per URL; a page that cannot be fetched carries an earlier grounding of the same page and
 * quote. The marks are written to the state's grounding file.
 */
export async function checkLocalCycles(
  ctx: RunContext,
  state: string,
  rows: readonly LocalCycleRow[],
): Promise<LocalCyclesCheckResult> {
  const before = await readLocalCycleChecks(ctx, state);
  const previous: Record<string, PreviousMarks[string]> = {};
  for (const row of rows) {
    const entry = checkOfRow(before, row);
    if (entry !== null) {
      previous[localCycleKey(row)] = {
        grounded: entry.grounded,
        checked_at: entry.checked_at,
        text_sha256: entry.text_sha256,
        reason: entry.reason,
        source_url: entry.source_url,
        quote: row.quote,
      };
    }
  }
  const marks = await groundCited(
    ctx,
    rows.map((row) => ({
      path: localCycleKey(row),
      node: { source_url: row.source_url, quote: row.quote, citation: localCycleKey(row) },
    })),
    { state, previous, allowSavedCitation: true, allowStructuredText: true },
  );
  const out: Record<string, LocalCycleCheck> = {};
  const failed: { key: string; reason: string }[] = [];
  const unchecked: { key: string; reason: string }[] = [];
  let grounded = 0;
  for (const row of rows) {
    const key = localCycleKey(row);
    const mark: GroundedMark = marks[key] ?? {
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'fetch_error',
    };
    out[key] = {
      source_url: row.source_url,
      quote_sha256: quoteSha256(row.quote),
      grounded: mark.grounded,
      reason: mark.reason,
      checked_at: mark.checked_at,
      text_sha256: mark.text_sha256,
    };
    if (mark.grounded) {
      grounded += 1;
    } else if (READ_REASONS.has(mark.reason)) {
      failed.push({ key, reason: mark.reason });
    } else {
      unchecked.push({ key, reason: mark.reason });
    }
  }
  const file: LocalCycleChecksFile = {
    schema_version: 1,
    state,
    written_at: ctx.now.toISOString(),
    rows: out,
  };
  await ctx.bucket.putJson(localCycleChecksKey(state), file, LocalCycleChecksFileSchema);
  return { file, rows: rows.length, grounded, failed, unchecked };
}

/** The counts of the page cycles stage 4 reads, in the order its check lists them. */
export const PAGE_CYCLE_COUNTS = [
  'page_cycle_rows',
  'page_cycle_unmatched',
  'page_cycle_unscheduled',
  'page_cycle_ungrounded',
] as const;
export type PageCycleCounts = Record<(typeof PAGE_CYCLE_COUNTS)[number], number>;

/** The cycle row of a grounded page row (D-1016 A2): the page and its quote as the citation. */
function pageCycleRow(row: LocalCycleRow, checkedAt: string | null): DerivedCycleRow {
  return {
    first: row.first,
    every: row.every,
    citation: {
      citation: row.citation ?? `Election page, read ${row.read_on}`,
      sourceUrl: row.source_url,
      quote: row.quote,
      validFrom: row.read_on,
      validTo: null,
    },
    result_key: null,
    checked_at: checkedAt,
    basis: 'page',
    ...(row.election_date !== undefined ? { election_date: row.election_date } : {}),
    ...(row.status !== undefined ? { status: row.status } : {}),
    ...(row.seats_up !== undefined ? { seats_up: row.seats_up } : {}),
    ...(row.second_date !== undefined ? { second_date: row.second_date } : {}),
    ...(row.second_kind !== undefined ? { second_kind: row.second_kind } : {}),
  };
}

/**
 * The page cycle of each office reference, by slug. A row is matched to the one reference of its
 * unit, office type and seat (a by-district office's label, or the at-large office), and is used
 * only when that office has a schedule (a page gives years, not dates) and the row's quote is
 * grounded in the state's grounding file. A row that matches no office or more than one is
 * counted unmatched.
 */
export function pageCycles(input: {
  readonly refs: readonly OfficeRefRow[];
  readonly rows: readonly LocalCycleRow[];
  readonly checks: LocalCycleChecksFile | null;
}): { readonly cycles: ReadonlyMap<string, DerivedCycleRow>; readonly counts: PageCycleCounts } {
  const counts: PageCycleCounts = {
    page_cycle_rows: input.rows.length,
    page_cycle_unmatched: 0,
    page_cycle_unscheduled: 0,
    page_cycle_ungrounded: 0,
  };
  const cycles = new Map<string, DerivedCycleRow>();
  if (input.rows.length === 0) {
    return { cycles, counts };
  }
  const bySeat = new Map<string, OfficeRefRow[]>();
  const bySeatAndTemplate = new Map<string, OfficeRefRow[]>();
  for (const ref of input.refs) {
    const seatKey = [ref.jurisdiction_key, ref.office_type_id, seatKeyOf(ref) ?? ''].join('|');
    const list = bySeat.get(seatKey) ?? [];
    list.push(ref);
    bySeat.set(seatKey, list);
    if (ref.template_key !== null) {
      const keyed = `${seatKey}|${ref.template_key}`;
      const keyedList = bySeatAndTemplate.get(keyed) ?? [];
      keyedList.push(ref);
      bySeatAndTemplate.set(keyed, keyedList);
    }
  }
  for (const row of input.rows) {
    if (row.status === 'cancelled') {
      continue;
    }
    const key = localCycleKey(row);
    const matches =
      row.template_key !== undefined ? (bySeatAndTemplate.get(key) ?? []) : (bySeat.get(key) ?? []);
    const ref = matches.length === 1 ? matches[0] : undefined;
    if (ref === undefined) {
      counts.page_cycle_unmatched += 1;
      continue;
    }
    if (ref.schedule === null && row.election_date === undefined) {
      counts.page_cycle_unscheduled += 1;
      continue;
    }
    const check = checkOfRow(input.checks, row);
    if (check === null || !check.grounded) {
      counts.page_cycle_ungrounded += 1;
      continue;
    }
    cycles.set(ref.slug, pageCycleRow(row, check.checked_at));
  }
  return { cycles, counts };
}

/** Whether two cycles elect in the same years. */
export function cyclesAgree(a: DerivedCycleRow, b: DerivedCycleRow): boolean {
  return a.every === b.every && (a.first - b.first) % a.every === 0;
}

/** The counts of the merge, in the order stage 4's check lists them. */
export const CYCLE_MERGE_COUNTS = [
  'result_cycle_offices',
  'page_cycle_offices',
  'page_cycle_agreed',
  'cycle_conflicts',
] as const;
export type CycleMergeCounts = Record<(typeof CYCLE_MERGE_COUNTS)[number], number>;

/**
 * The conflicts row of an office whose result and page cycles disagree (D-944): the spacing when
 * it differs, else the first year. Neither value is used; `chosen` holds the result's only
 * because the row's shape needs one side there.
 */
function conflictRow(
  ref: OfficeRefRow,
  result: DerivedCycleRow,
  page: DerivedCycleRow,
  now: Date,
): ConflictRow {
  const every = result.every !== page.every;
  return {
    table: 'offices',
    row_key: ref.slug,
    field: every ? 'election_cycle_every' : 'election_cycle_first',
    chosen: {
      value: String(every ? result.every : result.first),
      source_url: result.citation.sourceUrl,
      checked_at: result.checked_at ?? now.toISOString(),
    },
    others: [
      {
        value: String(every ? page.every : page.first),
        source_url: page.citation.sourceUrl,
        quote: page.citation.quote,
        checked_at: page.checked_at ?? now.toISOString(),
      },
    ],
  };
}

/**
 * Each office's cycle from its result cycle and its page cycle (D-1016 A2): the result's when
 * only it exists or both agree, the page's when only it exists, and none when they disagree, with
 * the disagreement as a conflicts row, so the office's years read unknown. A page that disagrees
 * with a board's deciding class but agrees with another of its classes (`held`) is no
 * disagreement: the result cycle of the page's class is used.
 */
export function mergeCycles(input: {
  readonly refs: readonly OfficeRefRow[];
  readonly results: ReadonlyMap<string, DerivedCycleRow>;
  readonly pages: ReadonlyMap<string, DerivedCycleRow>;
  readonly held: ReadonlyMap<string, readonly HeldCycle[]>;
  readonly now: Date;
}): {
  readonly cycles: ReadonlyMap<string, DerivedCycleRow>;
  readonly conflicts: readonly ConflictRow[];
  readonly counts: CycleMergeCounts;
} {
  const counts: CycleMergeCounts = {
    result_cycle_offices: 0,
    page_cycle_offices: 0,
    page_cycle_agreed: 0,
    cycle_conflicts: 0,
  };
  const cycles = new Map<string, DerivedCycleRow>();
  const conflicts: ConflictRow[] = [];
  const seen = new Set<string>();
  for (const ref of input.refs) {
    if (seen.has(ref.slug)) {
      continue;
    }
    seen.add(ref.slug);
    const page = input.pages.get(ref.slug);
    const deciding = input.results.get(ref.slug);
    const result =
      deciding === undefined || page === undefined || cyclesAgree(deciding, page)
        ? deciding
        : (input.held
            .get(ref.slug)
            ?.find(({ cycle, onlyFirst }) => !onlyFirst && cyclesAgree(cycle, page))?.cycle ??
          deciding);
    if (result !== undefined && page !== undefined) {
      if (cyclesAgree(result, page)) {
        const hasPageDetails =
          page.election_date !== undefined ||
          page.status !== undefined ||
          page.seats_up !== undefined ||
          page.second_date !== undefined;
        const mergedRow: DerivedCycleRow = hasPageDetails
          ? {
              ...result,
              ...(page.election_date !== undefined
                ? {
                    election_date: page.election_date,
                    citation: page.citation,
                    checked_at: page.checked_at ?? result.checked_at,
                  }
                : {}),
              ...(page.status !== undefined ? { status: page.status } : {}),
              ...(page.seats_up !== undefined ? { seats_up: page.seats_up } : {}),
              ...(page.second_date !== undefined ? { second_date: page.second_date } : {}),
              ...(page.second_kind !== undefined ? { second_kind: page.second_kind } : {}),
            }
          : result;
        cycles.set(ref.slug, mergedRow);
        counts.result_cycle_offices += 1;
        counts.page_cycle_agreed += 1;
      } else {
        conflicts.push(conflictRow(ref, result, page, input.now));
        counts.cycle_conflicts += 1;
      }
    } else if (result !== undefined) {
      cycles.set(ref.slug, result);
      counts.result_cycle_offices += 1;
    } else if (page !== undefined) {
      cycles.set(ref.slug, page);
      counts.page_cycle_offices += 1;
    }
  }
  return { cycles, conflicts, counts };
}

/**
 * Overrides template default `term_years` on single-seat offices (such as municipal mayors whose
 * charter sets a 3- or 4-year term while the state statutory default is 2 years) when a grounded
 * `data/local-cycles/<st>.yaml` page row survives `mergeCycles` without conflict and specifies a
 * different `every` interval. Updates both `BOffice` and `OfficeRefRow` before election expansion
 * so rules schedules filter by the city's actual term length.
 */
export function applyPageCycleTermLengths(input: {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly pages: ReadonlyMap<string, DerivedCycleRow>;
  readonly merged: ReadonlyMap<string, DerivedCycleRow>;
  readonly checkedAt: string;
}): {
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly overridden: number;
} {
  if (input.pages.size === 0 || input.merged.size === 0) {
    return { offices: input.offices, officeRefs: input.officeRefs, overridden: 0 };
  }
  const overrides = new Map<string, DerivedCycleRow>();
  for (const ref of input.officeRefs) {
    if (ref.seats !== 1) continue;
    const page = input.pages.get(ref.slug);
    if (page === undefined || !input.merged.has(ref.slug)) continue;
    if (ref.term_years === page.every) continue;
    overrides.set(ref.slug, page);
  }
  if (overrides.size === 0) {
    return { offices: input.offices, officeRefs: input.officeRefs, overridden: 0 };
  }
  const nextOffices = input.offices.map((office) => {
    const page = overrides.get(office.slug);
    if (page === undefined) return office;
    const meta: FieldMetaRow = FieldMetaRowSchema.parse({
      source_url: page.citation.sourceUrl,
      quote: page.citation.quote,
      confidence: 'medium',
      checked_at: page.checked_at ?? input.checkedAt,
      rule_citation: page.citation.citation,
    });
    return BOfficeSchema.parse({
      ...office,
      term_years: page.every,
      field_meta: {
        ...office.field_meta,
        term_years: meta,
      },
    });
  });
  const nextRefs = input.officeRefs.map((ref) => {
    const page = overrides.get(ref.slug);
    if (page === undefined) return ref;
    return OfficeRefRowSchema.parse({
      ...ref,
      term_years: page.every,
    });
  });
  return { offices: nextOffices, officeRefs: nextRefs, overridden: overrides.size };
}

/**
 * Refreshes the Florida Division of Elections Local Election Calendar against the committed
 * Florida city vote-days register (`data/fl-city-vote-days.yaml`), returning verified next and
 * prior vote days while holding runoff-only cities until a primary or general date is published.
 */
export async function refreshFlLocalElectionCalendar(
  ctx: RunContext,
  opts: { readonly years?: readonly number[] } = {},
): Promise<FlLocalCalendarReadResult> {
  const saved = await loadFlCityVoteDays();
  return readFlLocalElectionCalendar(ctx, {
    ...(opts.years !== undefined ? { years: opts.years } : {}),
    cities: saved.cities.map((c) => ({
      unitKey: c.unit_key,
      name: c.name,
      county: c.county,
    })),
  });
}
