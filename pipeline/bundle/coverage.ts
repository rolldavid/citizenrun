// PIPE-coverage-stats: written with every full bundle to reports/coverage/<version>.json.
import {
  FRESHNESS_FAMILIES,
  IsoInstantSchema,
  RefIdSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { FreshnessFamily } from '@citizenrun/shared';
import { z } from 'zod';
import { readConflicts } from '../lib/conflicts.ts';
import { FRESHNESS_TABLES, freshnessRow, staleFieldCounts } from '../lib/freshness.ts';
import type { FreshnessRow } from '../lib/freshness.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import type { AssembledRows } from './assemble.ts';
import type { BundleInputs, StateInputs } from './inputs.ts';

const n = z.int().min(0);

/** Per family, the fields counted and those past their target (PIPE-freshness `staleFieldCounts`). */
const FreshnessCountsSchema = z.record(
  z.enum(FRESHNESS_FAMILIES),
  z.strictObject({ fields: n, past_target: n }),
);

const ByOfficeTypeSchema = z.strictObject({
  offices: n,
  pay_known: n,
  deadline_known: n,
  fee_known: n,
  signatures_known: n,
  where_known: n,
  results_source: z.enum(['state_export', 'medsl', 'estimate', 'mixed']),
  confidence: z.strictObject({ high: n, medium: n, low: n }),
});

const StateStatsSchema = z.strictObject({
  units: z.strictObject({
    county: n,
    city: n,
    township: n,
    school_district: n,
    special_district: n,
    coop: n,
    party: n,
  }),
  units_with_website: n,
  units_website_valid: n,
  districts: z.strictObject({ exact: n, parent_fallback: n, county_approx: n }),
  offices: z.strictObject({ total: n, placeholder: n }),
  by_office_type: z.record(RefIdSchema, ByOfficeTypeSchema),
  template: z.enum(['valid', 'invalid', 'none']),
  rules: z
    .strictObject({ fixtures: n, passing: z.boolean(), newest_source: z.string().nullable() })
    .nullable(),
  filing_adapter: z.strictObject({
    id: z.string().nullable(),
    status: z.enum(['adapter', 'none']),
    reason: z.string().nullable(),
  }),
  blocked_hosts: z.array(z.string()),
  ai: z.strictObject({ units_extracted: n, units_queued: n, budget_exhausted: z.boolean() }),
  quotes_ungrounded: n,
  reported: z.record(z.string().min(1), n),
  freshness: FreshnessCountsSchema,
  /** The rows of the state's reports/conflicts/<stage>/<ST>.ndjson.gz files. */
  conflicts: n,
});

/** PIPE-coverage-stats without `filing_adapters` and `results_export`, which come with the filing adapters. */
export const CoverageStatsSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/),
  generated_at: IsoInstantSchema,
  states: z.record(StateCodeSchema, StateStatsSchema),
  missing_states: z.array(StateCodeSchema),
});
export type CoverageStats = z.infer<typeof CoverageStatsSchema>;
type StateStats = z.infer<typeof StateStatsSchema>;

/** The fields of CoverageStats that stage 1's counters fill; every other counter is reported. */
const STAGE1_FIELDS = /^(units:[a-z_]+|units_with_website|units_website_valid|districts:[a-z_]+)$/;

const ACT_ON_OFFICE_FIELDS = [
  'pay_annual_cents',
  'pay_amount_cents',
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
] as const;

const COUNT_PAIR = /^([A-Za-z0-9_:.-]+)=(\d+)$/;

export type CoverageInput = {
  readonly version: string;
  readonly now: Date;
  readonly today: string;
  readonly inputs: BundleInputs;
  /** Each bundle state's rows after step 4, with the writer's own counts. */
  readonly states: readonly {
    readonly state: string;
    readonly rows: AssembledRows;
    readonly counts: Readonly<Record<string, number>>;
  }[];
  /** The states with a data/templates/<st>.yaml file. */
  readonly templateStates: ReadonlySet<string>;
  /** The rules entry of each state: null when the state has no rules module. */
  readonly rules: ReadonlyMap<
    string,
    {
      readonly fixtures: number;
      readonly passing: boolean;
      readonly newest_source: string | null;
    } | null
  >;
  /** Each stage's blocking check names; the other checks with `name=count` details are reported. */
  readonly blockingChecks: Readonly<Record<string, readonly string[]>>;
  /**
   * Each state's `filing_adapter` from the registered adapters, given by a writer whose revision
   * carries filings; without it every state reads `no_adapter`, as before filings.
   */
  readonly filingAdapters?: ReadonlyMap<string, StateStats['filing_adapter']>;
  /** Each state's conflict rows (`conflictCounts`); a state not in the map has none. */
  readonly conflicts?: ReadonlyMap<string, number>;
};

/** The number of conflict rows of each state, read from reports/conflicts/ (PIPE-coverage-stats). */
export async function conflictCounts(
  ctx: Pick<RunContext, 'bucket'>,
  states: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  for (const state of states) {
    out.set(state, (await readConflicts(ctx, state)).length);
  }
  return out;
}

/** The freshness counters of one state's rows at the bundle's build time. */
function freshnessCounts(
  state: string,
  rows: AssembledRows,
  ctx: CoverageInput,
): StateStats['freshness'] {
  const counts = Object.fromEntries(
    FRESHNESS_FAMILIES.map((family) => [family, { fields: 0, past_target: 0 }]),
  ) as Record<FreshnessFamily, { fields: number; past_target: number }>;
  const windowOpen = rows.filing_tracks.some(
    (track) =>
      track.opens_on !== null &&
      track.closes_on !== null &&
      track.opens_on <= ctx.today &&
      ctx.today <= track.closes_on,
  );
  const fields: FreshnessRow[] = [];
  for (const table of FRESHNESS_TABLES) {
    for (const row of rows[table]) fields.push(freshnessRow(table, state, row));
  }
  const windowOpenStates = new Set(windowOpen ? [state] : []);
  for (const row of staleFieldCounts(fields, ctx.now, { windowOpenStates })) {
    counts[row.family] = { fields: row.fields, past_target: row.past_target };
  }
  return counts;
}

function keep(reported: Record<string, number>, name: string, value: number): void {
  reported[name] = Math.max(reported[name] ?? 0, value);
}

function isBlocking(names: readonly string[], check: string): boolean {
  return names.some((name) => check === name || check.startsWith(`${name}:`));
}

function reportChecks(
  reported: Record<string, number>,
  meta: StageMeta | null,
  blocking: Readonly<Record<string, readonly string[]>>,
): void {
  if (meta === null) return;
  for (const check of meta.checks) {
    if (isBlocking(blocking[meta.stage] ?? [], check.name)) continue;
    for (const token of check.detail.split(/\s+/)) {
      const pair = COUNT_PAIR.exec(token);
      if (pair?.[1] !== undefined && pair[2] !== undefined) {
        keep(reported, pair[1], Number(pair[2]));
      }
    }
  }
}

function templateStatus(input: StateInputs, hasFile: boolean): StateStats['template'] {
  if (!hasFile) return 'none';
  const { meta, failure, output } = input.templates;
  if (meta === null || output === null) return 'invalid';
  return failure !== null && failure.finishedAt > meta.finished_at ? 'invalid' : 'valid';
}

function stateStats(
  input: StateInputs,
  rows: AssembledRows,
  counts: Readonly<Record<string, number>>,
  ctx: CoverageInput,
): StateStats {
  const units: StateStats['units'] = {
    county: 0,
    city: 0,
    township: 0,
    school_district: 0,
    special_district: 0,
    coop: 0,
    party: 0,
  };
  for (const row of rows.jurisdictions) {
    if (row.kind !== 'state') units[row.kind] += 1;
  }
  const districts = { exact: 0, parent_fallback: 0, county_approx: 0 };
  for (const row of rows.districts) districts[row.geometry_quality] += 1;

  const electionDates = new Map(rows.elections.map((e) => [e.source_key, e]));
  const deadlineOffices = new Set<string>();
  for (const track of rows.filing_tracks) {
    const election = electionDates.get(track.election_key);
    if (track.closes_on !== null && election !== undefined && election.election_date >= ctx.today) {
      deadlineOffices.add(election.office_key);
    }
  }
  const withResults = new Set(rows.results.map((row) => row.office_key));
  const typeResults = new Map<string, { with: number; without: number }>();
  const byType: StateStats['by_office_type'] = {};
  for (const office of rows.offices) {
    const tally = typeResults.get(office.office_type_id) ?? { with: 0, without: 0 };
    if (withResults.has(office.slug)) tally.with += 1;
    else tally.without += 1;
    typeResults.set(office.office_type_id, tally);
    const entry = (byType[office.office_type_id] ??= {
      offices: 0,
      pay_known: 0,
      deadline_known: 0,
      fee_known: 0,
      signatures_known: 0,
      where_known: 0,
      results_source: 'estimate',
      confidence: { high: 0, medium: 0, low: 0 },
    });
    entry.offices += 1;
    if (office.pay_annual_cents !== null || office.pay_amount_cents !== null) entry.pay_known += 1;
    if (deadlineOffices.has(office.source_key)) entry.deadline_known += 1;
    if (office.filing_fee_cents !== null) entry.fee_known += 1;
    if (office.signatures_required !== null) entry.signatures_known += 1;
    if (office.where_to_file !== null) entry.where_known += 1;
    for (const field of ACT_ON_OFFICE_FIELDS) {
      const meta = office.field_meta[field];
      if (meta !== undefined) entry.confidence[meta.confidence] += 1;
    }
  }

  // Every result is a MEDSL row until state exports arrive (PIPE-coverage-stats, D-322).
  for (const [type, tally] of typeResults) {
    const entry = byType[type];
    if (entry === undefined) continue;
    entry.results_source = tally.with === 0 ? 'estimate' : tally.without === 0 ? 'medsl' : 'mixed';
  }

  const reported: Record<string, number> = {};
  for (const meta of [
    input.base.meta,
    input.known.meta,
    input.coops.meta,
    input.templates.meta,
    input.expand.meta,
    input.deadlines.meta,
    input.people.meta,
    input.results?.meta ?? null,
    input.money?.meta ?? null,
    input.lean?.meta ?? null,
  ]) {
    reportChecks(reported, meta, ctx.blockingChecks);
  }
  for (const row of input.base.coverage) {
    if (!STAGE1_FIELDS.test(row.name)) keep(reported, row.name, row.value);
  }
  for (const [name, value] of Object.entries(counts)) keep(reported, name, value);

  return {
    units,
    units_with_website: input.fips === null ? 0 : (ctx.inputs.listingWebsites.get(input.fips) ?? 0),
    units_website_valid: rows.jurisdictions.filter(
      (row) => row.source_key.startsWith('census:') && row.website !== null,
    ).length,
    districts,
    offices: {
      total: rows.offices.length,
      placeholder: rows.offices.filter((office) => office.placeholder).length,
    },
    by_office_type: byType,
    template: templateStatus(input, ctx.templateStates.has(input.state)),
    rules: ctx.rules.get(input.state) ?? null,
    filing_adapter: ctx.filingAdapters?.get(input.state) ?? {
      id: null,
      status: 'none',
      reason: 'no_adapter',
    },
    blocked_hosts: [...input.blockedHosts],
    ai: {
      units_extracted: input.extraction?.unitsExtracted ?? 0,
      units_queued: input.extraction?.unitsQueued ?? 0,
      budget_exhausted: ctx.inputs.aiStopped ?? false,
    },
    quotes_ungrounded: input.templates.quotes.filter((quote) => !quote.grounded).length,
    reported,
    freshness: freshnessCounts(input.state, rows, ctx),
    conflicts: ctx.conflicts?.get(input.state) ?? 0,
  };
}

/** The coverage stats of a full bundle. */
export function coverageStats(input: CoverageInput): CoverageStats {
  const states: Record<string, StateStats> = {};
  for (const state of input.inputs.states) {
    const built = input.states.find((s) => s.state === state.state);
    if (built === undefined) continue;
    states[state.state] = stateStats(state, built.rows, built.counts, input);
  }
  return CoverageStatsSchema.parse({
    version: input.version,
    generated_at: input.now.toISOString(),
    states,
    missing_states: input.inputs.missing.map((m) => m.state).sort(),
  });
}
