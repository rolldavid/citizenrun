// `pnpm pipeline coverage-diff --before <version> --after <version> [--out <path>]` (D-1005): the
// difference of two coverage reports (PIPE-coverage-stats) per state, office level and counter.
// Reads two reports from the home and data/office-types.yaml, writes
// `reports/coverage-diff/<before>..<after>.json`, and logs counts only.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { IsoInstantSchema, LevelSchema, RefIdSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  CoverageStatsSchema,
  isPartyCommitteeOfficeType,
  summarizeStateSeatCoverage,
} from '../bundle/coverage.ts';
import type { CoverageStats } from '../bundle/coverage.ts';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { dataDir as defaultDataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';

/** An office level of data/office-types.yaml. */
export type OfficeLevel = z.infer<typeof LevelSchema>;

/**
 * A row's level: an office type's level for a `by_office_type` counter, `state` for a state-wide
 * counter, and `unknown` for a type data/office-types.yaml does not list.
 */
export const DIFF_LEVELS = ['federal', 'state', 'county', 'local', 'special', 'unknown'] as const;
export type DiffLevel = (typeof DIFF_LEVELS)[number];

const count = z.int().min(0);

export const CoverageDiffRowSchema = z.strictObject({
  state: StateCodeSchema,
  level: z.enum(DIFF_LEVELS),
  /** The counter's path in the state's stats: `pay_known`, `confidence.high`, `units.county`. */
  field: z.string().min(1).max(120),
  before: count,
  after: count,
  delta: z.int(),
  /** The counter is missing from one of the two reports, which reads it as 0. */
  new_counter: z.boolean(),
});
export type CoverageDiffRow = z.infer<typeof CoverageDiffRowSchema>;

export const SeatDeltaBlockSchema = z.strictObject({
  before: count,
  after: count,
  delta: z.int(),
});
export type SeatDeltaBlock = z.infer<typeof SeatDeltaBlockSchema>;

export const StateSeatDiffRowSchema = z.strictObject({
  state: StateCodeSchema,
  seats_with_person: SeatDeltaBlockSchema,
  seats_with_address: SeatDeltaBlockSchema,
  seats_with_neither: SeatDeltaBlockSchema,
  seats_on_hold: SeatDeltaBlockSchema,
});
export type StateSeatDiffRow = z.infer<typeof StateSeatDiffRowSchema>;

export const OfficeKindSeatDiffRowSchema = z.strictObject({
  state: StateCodeSchema,
  office_type_id: RefIdSchema,
  party_committee: z.boolean(),
  seats_with_person: SeatDeltaBlockSchema,
  seats_with_address: SeatDeltaBlockSchema,
  seats_with_neither: SeatDeltaBlockSchema,
  seats_on_hold: SeatDeltaBlockSchema,
});
export type OfficeKindSeatDiffRow = z.infer<typeof OfficeKindSeatDiffRowSchema>;

export const ScorecardGapRowSchema = z.strictObject({
  state: StateCodeSchema,
  seats_that_count: count,
  names_on_main_today_estimated: count,
  named_after_the_plan: count,
  actual_seats_with_person: count,
  actual_seats_with_address: count,
  actual_seats_with_neither: count,
  actual_seats_on_hold: count,
  gap_vs_main_today: z.int(),
  gap_vs_plan_target: z.int(),
  remaining_to_plan_target: count,
  remaining_to_full_count: count,
});
export type ScorecardGapRow = z.infer<typeof ScorecardGapRowSchema>;

/** `reports/coverage-diff/<before>..<after>.json`. */
export const CoverageDiffReportSchema = z.strictObject({
  version: z.literal(1),
  generated_at: IsoInstantSchema,
  before: z.string().min(1).max(64),
  after: z.string().min(1).max(64),
  rows: z.array(CoverageDiffRowSchema),
  seat_by_state: z.array(StateSeatDiffRowSchema).optional(),
  seat_by_office_kind: z.array(OfficeKindSeatDiffRowSchema).optional(),
  scorecard_gaps: z.array(ScorecardGapRowSchema).optional(),
});
export type CoverageDiffReport = z.infer<typeof CoverageDiffReportSchema>;

/** A coverage report the home does not hold, or one that fails its schema. */
export class CoverageReportMissing extends Error {
  override readonly name = 'CoverageReportMissing';
}

type StateStats = CoverageStats['states'][string];

const LEVEL_ORDER: ReadonlyMap<string, number> = new Map(
  DIFF_LEVELS.map((level, index) => [level, index] as const),
);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Every non-negative integer leaf of a value, by its dotted path; strings, booleans and lists are not counters. */
function counters(value: unknown, path: string, out: Map<string, number>): void {
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 0 && path !== '') {
      out.set(path, (out.get(path) ?? 0) + value);
    }
    return;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    counters(child, path === '' ? key : `${path}.${key}`, out);
  }
}

const SEP = '\u0000';

/** One state's counters by `<level>\0<field>`: each office type's summed into its level. */
function stateCounters(
  stats: StateStats,
  levels: ReadonlyMap<string, OfficeLevel>,
): Map<string, number> {
  const byLevel = new Map<DiffLevel, Map<string, number>>();
  const into = (level: DiffLevel): Map<string, number> => {
    const found = byLevel.get(level);
    if (found !== undefined) return found;
    const created = new Map<string, number>();
    byLevel.set(level, created);
    return created;
  };
  for (const [type, typeStats] of Object.entries(stats.by_office_type)) {
    counters(typeStats, '', into(levels.get(type) ?? 'unknown'));
  }
  const levelState = into('state');
  for (const [key, value] of Object.entries(stats)) {
    if (key !== 'by_office_type') counters(value, key, levelState);
  }
  const out = new Map<string, number>();
  for (const [level, fields] of byLevel) {
    for (const [field, value] of fields) out.set(`${level}${SEP}${field}`, value);
  }
  return out;
}

/**
 * The difference of two coverage reports: one row per state, level and counter of either report.
 * `by_office_type` counters are summed by their type's level (`levels`, from data/office-types.yaml);
 * the state-wide counters are level `state`. A counter missing from one side reads as 0 and is
 * flagged `new_counter`. Rows are in state, level, then field order.
 */
export function coverageDiff(
  before: CoverageStats,
  after: CoverageStats,
  levels: ReadonlyMap<string, OfficeLevel>,
): CoverageDiffRow[] {
  const states = [...new Set([...Object.keys(before.states), ...Object.keys(after.states)])];
  const rows: CoverageDiffRow[] = [];
  for (const state of states) {
    const left = before.states[state];
    const right = after.states[state];
    const a = left === undefined ? new Map<string, number>() : stateCounters(left, levels);
    const b = right === undefined ? new Map<string, number>() : stateCounters(right, levels);
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      const [level, field] = key.split(SEP) as [DiffLevel, string];
      const was = a.get(key);
      const now = b.get(key);
      rows.push({
        state,
        level,
        field,
        before: was ?? 0,
        after: now ?? 0,
        delta: (now ?? 0) - (was ?? 0),
        new_counter: was === undefined || now === undefined,
      });
    }
  }
  return rows.sort(
    (x, y) =>
      byteOrder(x.state, y.state) ||
      (LEVEL_ORDER.get(x.level) ?? 0) - (LEVEL_ORDER.get(y.level) ?? 0) ||
      byteOrder(x.field, y.field),
  );
}

function seatDelta(before: number, after: number): SeatDeltaBlock {
  return { before, after, delta: after - before };
}

/**
 * Computes per-state (public seats excluding party committees; `seats_on_hold` strictly apart)
 * and per-office-kind 3-way seat totals + deltas between two coverage reports.
 */
export function seatCoverageDiff(
  before: CoverageStats,
  after: CoverageStats,
): {
  readonly byState: StateSeatDiffRow[];
  readonly byOfficeKind: OfficeKindSeatDiffRow[];
  readonly hasSeatCounts: boolean;
} {
  const states = [...new Set([...Object.keys(before.states), ...Object.keys(after.states)])].sort(
    byteOrder,
  );
  const byState: StateSeatDiffRow[] = [];
  const byOfficeKind: OfficeKindSeatDiffRow[] = [];
  let hasSeatCounts = false;

  for (const state of states) {
    const left = before.states[state];
    const right = after.states[state];
    const leftSummary = summarizeStateSeatCoverage(left?.by_office_type ?? {});
    const rightSummary = summarizeStateSeatCoverage(right?.by_office_type ?? {});
    if (leftSummary.hasSeatCounts || rightSummary.hasSeatCounts) {
      hasSeatCounts = true;
    }
    byState.push({
      state,
      seats_with_person: seatDelta(
        leftSummary.public.seats_with_person,
        rightSummary.public.seats_with_person,
      ),
      seats_with_address: seatDelta(
        leftSummary.public.seats_with_address,
        rightSummary.public.seats_with_address,
      ),
      seats_with_neither: seatDelta(
        leftSummary.public.seats_with_neither,
        rightSummary.public.seats_with_neither,
      ),
      seats_on_hold: seatDelta(leftSummary.public.seats_on_hold, rightSummary.public.seats_on_hold),
    });

    const officeTypes = [
      ...new Set([
        ...Object.keys(left?.by_office_type ?? {}),
        ...Object.keys(right?.by_office_type ?? {}),
      ]),
    ].sort(byteOrder);
    for (const officeTypeId of officeTypes) {
      const l = left?.by_office_type[officeTypeId];
      const r = right?.by_office_type[officeTypeId];
      if (
        l?.seats_with_person === undefined &&
        l?.seats_with_address === undefined &&
        l?.seats_with_neither === undefined &&
        l?.seats_on_hold === undefined &&
        r?.seats_with_person === undefined &&
        r?.seats_with_address === undefined &&
        r?.seats_with_neither === undefined &&
        r?.seats_on_hold === undefined
      ) {
        continue;
      }
      byOfficeKind.push({
        state,
        office_type_id: officeTypeId,
        party_committee: isPartyCommitteeOfficeType(officeTypeId),
        seats_with_person: seatDelta(l?.seats_with_person ?? 0, r?.seats_with_person ?? 0),
        seats_with_address: seatDelta(l?.seats_with_address ?? 0, r?.seats_with_address ?? 0),
        seats_with_neither: seatDelta(l?.seats_with_neither ?? 0, r?.seats_with_neither ?? 0),
        seats_on_hold: seatDelta(l?.seats_on_hold ?? 0, r?.seats_on_hold ?? 0),
      });
    }
  }

  return { byState, byOfficeKind, hasSeatCounts };
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function nonNegIntCell(raw: string | undefined): number {
  const cleaned = (raw ?? '').replace(/,/g, '').trim();
  if (!/^\d+$/u.test(cleaned)) return 0;
  return Number.parseInt(cleaned, 10);
}

/**
 * Compares actual public `seats_with_person` from `stats` (excluding party committees and
 * limited-electorate holds) against a `states.csv` scorecard without requiring `plans/` in CI.
 */
export function compareCoverageWithScorecard(
  stats: CoverageStats,
  scorecardCsvText: string,
): ScorecardGapRow[] {
  const lines = scorecardCsvText
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '');
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0] ?? '').map((col) => col.trim().toLowerCase());
  const idx = (name: string): number => header.indexOf(name);
  const stateIdx = idx('state');
  const seatsCountIdx = idx('seats_that_count');
  const mainTodayIdx = idx('names_on_main_today_estimated');
  const afterPlanIdx = idx('named_after_the_plan');
  if (stateIdx < 0) return [];

  const rows: ScorecardGapRow[] = [];
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const rawState = (cols[stateIdx] ?? '').trim().toUpperCase();
    if (!StateCodeSchema.safeParse(rawState).success) continue;
    const seatsThatCount = seatsCountIdx >= 0 ? nonNegIntCell(cols[seatsCountIdx]) : 0;
    const mainToday = mainTodayIdx >= 0 ? nonNegIntCell(cols[mainTodayIdx]) : 0;
    const afterPlan = afterPlanIdx >= 0 ? nonNegIntCell(cols[afterPlanIdx]) : 0;
    const summary = summarizeStateSeatCoverage(stats.states[rawState]?.by_office_type ?? {});
    const actualPerson = summary.public.seats_with_person;
    rows.push(
      ScorecardGapRowSchema.parse({
        state: rawState,
        seats_that_count: seatsThatCount,
        names_on_main_today_estimated: mainToday,
        named_after_the_plan: afterPlan,
        actual_seats_with_person: actualPerson,
        actual_seats_with_address: summary.public.seats_with_address,
        actual_seats_with_neither: summary.public.seats_with_neither,
        actual_seats_on_hold: summary.public.seats_on_hold,
        gap_vs_main_today: actualPerson - mainToday,
        gap_vs_plan_target: actualPerson - afterPlan,
        remaining_to_plan_target: Math.max(0, afterPlan - actualPerson),
        remaining_to_full_count: Math.max(0, seatsThatCount - actualPerson),
      }),
    );
  }
  return rows.sort((a, b) => byteOrder(a.state, b.state));
}

/** Extracts an optional `--scorecard <path>` CLI argument value. */
export function parseScorecardArg(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--scorecard' && argv[i + 1] !== undefined) {
      return argv[i + 1];
    }
    if (arg?.startsWith('--scorecard=')) {
      const value = arg.slice('--scorecard='.length);
      return value === '' ? undefined : value;
    }
  }
  return undefined;
}

const OfficeTypeLevelsSchema = z.array(z.looseObject({ id: RefIdSchema, level: LevelSchema }));

/** Each office type's level, from data/office-types.yaml. */
export async function loadOfficeTypeLevels(dir: string): Promise<Map<string, OfficeLevel>> {
  const rows = await readYamlFile(join(dir, 'office-types.yaml'), OfficeTypeLevelsSchema);
  return new Map(rows.map((row) => [row.id, row.level] as const));
}

export type CoverageDiffOptions = {
  readonly before: string;
  readonly after: string;
  /** A local file the report is also written to. */
  readonly out?: string;
  /** The `data/` folder; the repository's by default. */
  readonly dataDir?: string;
  /** Optional local path to a `states.csv` scorecard (never required in CI). */
  readonly scorecard?: string;
};

export type CoverageDiffResult = {
  readonly report: CoverageDiffReport;
  readonly key: string;
  /** Rows whose delta is not 0. */
  readonly changed: number;
};

async function readReport(ctx: RunContext, version: string): Promise<CoverageStats> {
  const key = bucketKeys.coverage(version);
  let stats: CoverageStats | null;
  try {
    stats = await ctx.bucket.getJson(key, CoverageStatsSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new CoverageReportMissing(`the coverage report of ${version} is not valid`);
    }
    throw error;
  }
  if (stats === null) {
    throw new CoverageReportMissing(`the home holds no coverage report of ${version}`);
  }
  return stats;
}

/** Reads both reports, writes the difference and logs one line per changed row (counts only). */
export async function runCoverageDiff(
  ctx: RunContext,
  opts: CoverageDiffOptions,
): Promise<CoverageDiffResult> {
  const key = bucketKeys.coverageDiff(opts.before, opts.after);
  const before = await readReport(ctx, opts.before);
  const after = await readReport(ctx, opts.after);
  const levels = await loadOfficeTypeLevels(opts.dataDir ?? defaultDataDir());
  const rows = coverageDiff(before, after, levels);
  const seats = seatCoverageDiff(before, after);
  const scorecardGaps =
    opts.scorecard === undefined
      ? undefined
      : compareCoverageWithScorecard(after, await readFile(opts.scorecard, 'utf8'));
  const report = CoverageDiffReportSchema.parse({
    version: 1,
    generated_at: ctx.now.toISOString(),
    before: opts.before,
    after: opts.after,
    rows,
    ...(seats.hasSeatCounts
      ? { seat_by_state: seats.byState, seat_by_office_kind: seats.byOfficeKind }
      : {}),
    ...(scorecardGaps !== undefined ? { scorecard_gaps: scorecardGaps } : {}),
  });
  await ctx.bucket.putJson(key, report, CoverageDiffReportSchema);
  if (opts.out !== undefined) {
    await mkdir(dirname(opts.out), { recursive: true });
    await writeFile(opts.out, `${JSON.stringify(report, null, 2)}\n`);
  }
  let changed = 0;
  for (const row of rows) {
    if (row.delta === 0) continue;
    changed += 1;
    ctx.log.info('coverage_diff.row', {
      state: row.state,
      officeLevel: row.level,
      field: row.field,
      before: row.before,
      after: row.after,
      delta: row.delta,
      newCounter: row.new_counter,
    });
  }
  ctx.log.info('coverage_diff.done', {
    rows: rows.length,
    changed,
    states: new Set(rows.map((row) => row.state)).size,
    dryRun: ctx.bucket.dryRun,
  });
  return { report, key, changed };
}

function fmtDelta(block: SeatDeltaBlock): string {
  const sign = block.delta >= 0 ? '+' : '';
  return `${String(block.after)} (${sign}${String(block.delta)})`;
}

/** The lines `coverage-diff` prints: counts only. */
export function coverageDiffLines(result: CoverageDiffResult): string[] {
  const { report } = result;
  const states = new Set(report.rows.map((row) => row.state)).size;
  const fresh = report.rows.filter((row) => row.new_counter).length;
  const lines = [
    `coverage-diff: ${report.before}..${report.after}`,
    `rows: ${String(report.rows.length)} in ${String(states)} states, ${String(result.changed)} changed, ${String(fresh)} new counters`,
    `report: ${result.key}`,
  ];
  for (const row of report.seat_by_state ?? []) {
    lines.push(
      `seats ${row.state}: with_person=${fmtDelta(row.seats_with_person)}, with_address=${fmtDelta(row.seats_with_address)}, with_neither=${fmtDelta(row.seats_with_neither)}, on_hold=${fmtDelta(row.seats_on_hold)}`,
    );
  }
  for (const row of report.seat_by_office_kind ?? []) {
    if (
      row.seats_with_person.delta === 0 &&
      row.seats_with_address.delta === 0 &&
      row.seats_with_neither.delta === 0 &&
      row.seats_on_hold.delta === 0
    ) {
      continue;
    }
    const kindLabel = row.party_committee ? `${row.office_type_id} [party]` : row.office_type_id;
    lines.push(
      `office-kind ${row.state}/${kindLabel}: with_person=${fmtDelta(row.seats_with_person)}, with_address=${fmtDelta(row.seats_with_address)}, with_neither=${fmtDelta(row.seats_with_neither)}, on_hold=${fmtDelta(row.seats_on_hold)}`,
    );
  }
  for (const gap of report.scorecard_gaps ?? []) {
    const planSign = gap.gap_vs_plan_target >= 0 ? '+' : '';
    const mainSign = gap.gap_vs_main_today >= 0 ? '+' : '';
    lines.push(
      `scorecard ${gap.state}: actual=${String(gap.actual_seats_with_person)} vs main_est=${String(gap.names_on_main_today_estimated)} (${mainSign}${String(gap.gap_vs_main_today)}) vs plan=${String(gap.named_after_the_plan)} (${planSign}${String(gap.gap_vs_plan_target)}), remaining_to_plan=${String(gap.remaining_to_plan_target)} of ${String(gap.seats_that_count)}`,
    );
  }
  return lines;
}
