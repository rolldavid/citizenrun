// PIPE-coverage-stats: written with every full bundle to reports/coverage/<version>.json.
import {
  FRESHNESS_FAMILIES,
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  StateCodeSchema,
  effectiveOpeningDate,
  isLimitedElectorate,
} from '@citizenrun/shared';
import type {
  BResult,
  FreshnessFamily,
  TemplateElectorate,
  WireElectorate,
} from '@citizenrun/shared';
import { BRecordBodySchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { CrawlPage } from '../crawl/change.ts';
import { CRAWL_CATEGORIES, changeEventKeys, readChangeEvents } from '../crawl/change-events.ts';
import { readAllIndexRows } from '../crawl/daily.ts';
import { readInventory } from '../crawl/inventory.ts';
import {
  SITE_REFUSALS,
  latestReportDay,
  readCrawlReports,
  siteUnreachable,
} from '../crawl/report.ts';
import { FINANCE_REGISTRATION_IDS } from '../filings/adapters/index.ts';
import { loadTableAdapterConfigs } from '../filings/adapters/table/config.ts';
import { FILINGS_STAGE, SourceFailureSchema } from '../filings/state-files.ts';
import type { SourceFailure } from '../filings/state-files.ts';
import { loadTimezoneRegister, zoneForState } from '../lib/timezones.ts';
import { openAmong, openWindows, windowsFromTracks } from '../filings/windows.ts';
import type { OpenWindows } from '../filings/windows.ts';
import { readConflicts } from '../lib/conflicts.ts';
import { loadSnapshotSources, loadSources, sourceHosts } from '../lib/data-files.ts';
import type { SnapshotSource, SourceEntry } from '../lib/data-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { HostRegistry } from '../lib/fetch/hosts.ts';
import { FRESHNESS_TABLES, freshnessRow, staleFieldCounts } from '../lib/freshness.ts';
import type { FreshnessRow } from '../lib/freshness.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import { RECORDS_STAGE } from '../records/bundle-rows.ts';
import { FINANCE_ADAPTERS } from '../sources/finance-adapters.ts';
import { isStateExportRow } from '../sources/state-results/merge.ts';
import type { AssembledRows } from './assemble.ts';
import type { BundleInputs, StateInputs } from './inputs.ts';
import { isPrecinctOffice } from './merge.ts';

const n = z.int().min(0);

/** Per family, the fields counted and those past their target (PIPE-freshness `staleFieldCounts`). */
const FreshnessCountsSchema = z.record(
  z.enum(FRESHNESS_FAMILIES),
  z.strictObject({ fields: n, past_target: n }),
);

/**
 * The daily crawl's counts of a state (D-945, PIPE-coverage-stats): sites in its inventory by
 * category, sites checked on the bundle's day, sites refused by reason on the latest crawl day,
 * sites unreachable for seven days or more and pages changed in the last seven days. A count the
 * home cannot give is null, which the report reads as "not known yet".
 */
export const CrawlCoverageSchema = z.strictObject({
  sites: z.record(z.enum(CRAWL_CATEGORIES), n).nullable(),
  sites_checked_on_day: n.nullable(),
  sites_refused: z.record(z.enum(SITE_REFUSALS), n).nullable(),
  sites_unreachable_7_days: n.nullable(),
  changed_pages_7_days: n.nullable(),
});
export type CrawlCoverage = z.infer<typeof CrawlCoverageSchema>;

/** Every daily crawl count not known yet. */
export const CRAWL_NOT_KNOWN: CrawlCoverage = Object.freeze({
  sites: null,
  sites_checked_on_day: null,
  sites_refused: null,
  sites_unreachable_7_days: null,
  changed_pages_7_days: null,
});

const ByOfficeTypeSchema = z.strictObject({
  offices: n,
  pay_known: n,
  deadline_known: n,
  fee_known: n,
  signatures_known: n,
  where_known: n,
  results_source: z.enum(['state_export', 'medsl', 'estimate', 'mixed']),
  confidence: z.strictObject({ high: n, medium: n, low: n }),
  // D-942: written by every bundle from the data lane; absent in a report written before it.
  pay_max_known: n.optional(),
  pay_min_known: n.optional(),
  benefits_known: n.optional(),
  full_time_known: n.optional(),
  /** Offices whose pay proof is High. */
  pay_high: n.optional(),
  /** Current holders whose party is known on a non-nonpartisan office. */
  party_known: n.optional(),
  /** Current holders on an office that is nonpartisan by law. */
  party_nonpartisan_office: n.optional(),
  /** Current holders without a party on a partisan or law-unknown office. */
  party_unknown: n.optional(),
  /** Current holders whose party proof names a second source. */
  party_two_sources: n.optional(),
  /** Current holders whose party proof records a conflicting source value. */
  party_conflict: n.optional(),
  /** Offices of this type with no statutory partisan answer recorded. */
  partisan_law_missing: n.optional(),
  /** Verified current holders standing in seats (`until === null`, capped at `office.seats`); URLs never count. */
  seats_with_person: n.optional(),
  /** Remaining unnamed seats where the office, body, or unit has an unread address (`body_page_url`, `contact_url`, jurisdiction `website`, or `unit_lead`/`body_lead`/`office_lead`). */
  seats_with_address: n.optional(),
  /** Remaining unnamed seats with neither a verified current holder nor an unread address. */
  seats_with_neither: n.optional(),
  /** Seats held apart because their electorate is restricted to landowners, water users, members, or farmers. Excluded from the 3-way public totals. */
  seats_on_hold: n.optional(),
});

/**
 * The budgets of the state's local units (PIPE-coverage-stats, D-942 O-H): `units` counts the
 * jurisdictions of a local kind (county, city, township, school and special districts), and of
 * those, `with_budget` the ones with a budget, `computed` the ones whose budget is the total
 * computed from the Census item codes (its proof cites the manual), `school_file` the ones whose
 * budget is a school finance file's figure, and `conflicts` the ones whose proof keeps a second
 * figure that differs.
 */
const BudgetCoverageSchema = z.strictObject({
  units: n,
  with_budget: n,
  computed: n,
  school_file: n,
  conflicts: n,
});

/**
 * The registered voters (PIPE-coverage-stats, D-942 O-G): the districts with a registration row,
 * the rows of each basis, and the registration stage's conflict count.
 */
const RegistrationCoverageSchema = z.strictObject({
  districts: n,
  eavs: n,
  state_statistics: n,
  conflicts: n,
});

/**
 * A record body's "records as of" line (D-945): the latest vote date its scope's newest
 * records output holds, null when it holds none, and when that output was built, so a body past
 * its target shows its age.
 */
export const RecordsAsOfSchema = z.strictObject({
  body_key: z.string().min(1).max(80),
  as_of: IsoDateSchema.nullable(),
  built_at: IsoInstantSchema,
});
export type RecordsAsOf = z.infer<typeof RecordsAsOfSchema>;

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
  /** Every list source of the state: its own, each county's, the FEC and a finance source. */
  filing_adapters: z.array(
    z.strictObject({
      id: z.string(),
      scope: z.enum(['state', 'county', 'federal', 'finance']),
      status: z.enum(['adapter', 'none']),
      reason: z.string().nullable(),
      county_geoid: z.string().nullable(),
      /**
       * How the list is read (PIPE-coverage-report): its own adapter, a configured table adapter, archived only
       * (`snapshot`), or not at all (`none`, with its reason). Absent from older reports.
       */
      list: z.enum(['adapter', 'table', 'snapshot', 'none']).optional(),
      /** Whether the list's jurisdiction has an open filing window; null for a national source or when not known. */
      window_open: z.boolean().nullable().optional(),
      /** The fetch time of the list's last `full` snapshot; null when it has none. */
      last_full_at: IsoInstantSchema.nullable().optional(),
    }),
  ),
  /** The state results export, from its `results_export:<ST>` check; null outside the export states. */
  results_export: z
    .strictObject({
      source: z.string(),
      status: z.enum(['loaded', 'robots', 'none']),
      dates: n,
      mapped: n,
      unmapped: n,
    })
    .nullable(),
  ai: z.strictObject({ units_extracted: n, units_queued: n, budget_exhausted: z.boolean() }),
  quotes_ungrounded: n,
  reported: z.record(z.string().min(1), n),
  freshness: FreshnessCountsSchema,
  /** The rows of the state's reports/conflicts/<stage>/<ST>.ndjson.gz files. */
  conflicts: n,
  /** The daily crawl's counts, present when the writer read them (`crawlCoverage`). */
  crawl: CrawlCoverageSchema.optional(),
  /** The local units' budgets (PIPE-budgets); always written, absent from older reports. */
  budgets: BudgetCoverageSchema.optional(),
  /** The districts' registered voters (PIPE-registration); always written, absent from older reports. */
  registration: RegistrationCoverageSchema.optional(),
  /** Each record body's records as of, present when the writer read them (`recordsAsOf`). */
  records: z.array(RecordsAsOfSchema).optional(),
});

/** PIPE-coverage-stats, with each state's `filing_adapters` and `results_export`. */
export const CoverageStatsSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/),
  generated_at: IsoInstantSchema,
  states: z.record(StateCodeSchema, StateStatsSchema),
  missing_states: z.array(StateCodeSchema),
});
export type CoverageStats = z.infer<typeof CoverageStatsSchema>;
type StateStats = z.infer<typeof StateStatsSchema>;
type ByOfficeType = z.infer<typeof ByOfficeTypeSchema>;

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

/** Unread address leads (`unit_lead`, `body_lead`, `office_lead`) that mark unnamed seats as having an address, never a named seat. */
export type UnreadAddressLead = {
  readonly kind: 'unit_lead' | 'body_lead' | 'office_lead';
  readonly url: string;
  readonly office_key?: string | null;
  readonly jurisdiction_key?: string | null;
};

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
  /**
   * The registers and records behind `filing_adapters`, the added `blocked_hosts` and the results
   * hosts (loadFilingCoverageInputs); without them `filing_adapters` is empty and every result row
   * counts as a MEDSL row.
   */
  readonly filingCoverage?: FilingCoverageInputs;
  /** Each state's conflict rows (`conflictCounts`); a state not in the map has none. */
  readonly conflicts?: ReadonlyMap<string, number>;
  /** Each state's daily crawl counts (`crawlCoverage`); a state not in the map has none known. */
  readonly crawl?: ReadonlyMap<string, CrawlCoverage>;
  /** Each scope's record bodies as of (`recordsAsOf`); a scope not in the map has none. */
  readonly records?: ReadonlyMap<string, readonly RecordsAsOf[]>;
  /** Optional unread address leads (`unit_lead`, `body_lead`, `office_lead`) for unnamed seat classification. */
  readonly unreadLeads?: readonly UnreadAddressLead[];
  /** Optional electorate override map keyed by office slug or office type id for limited-electorate holds. */
  readonly officeElectorates?: ReadonlyMap<string, TemplateElectorate | WireElectorate>;
  /**
   * Optional pre-extracted row-derived coverage metrics per state, allowing the bundle writer to
   * release discarded fresh rows of fallen-back states before loading the accepted edition.
   */
  readonly precomputedRowCoverage?: ReadonlyMap<string, StateRowCoverage>;
};

/** The number of conflict rows of each state, read from reports/conflicts/ (PIPE-coverage-stats). */
export async function conflictCounts(
  ctx: Pick<RunContext, 'bucket'>,
  states: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  // A single listing avoids hundreds of requests for absent stage/state pairs.
  const keys = new Set<string>();
  for await (const item of ctx.bucket.list('reports/conflicts/')) keys.add(item.key);
  const out = new Map<string, number>();
  for (const state of states) {
    out.set(state, (await readConflicts(ctx, state, keys)).length);
  }
  return out;
}

const DAY_MS = 86_400_000;

/**
 * Each scope's record bodies as of (D-945), from the newest complete records output of each
 * of `scopes` (`US` and the states): its `record_bodies` rows' `as_of` and the output's
 * `finished_at`. A scope with no output, or one that does not read, is left out (logged).
 */
export async function recordsAsOf(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  scopes: readonly string[],
): Promise<ReadonlyMap<string, readonly RecordsAsOf[]>> {
  const out = new Map<string, readonly RecordsAsOf[]>();
  for (const scope of scopes) {
    const meta = await readStageMeta(ctx.bucket, RECORDS_STAGE, scope);
    if (meta === null) continue;
    const rows: RecordsAsOf[] = [];
    try {
      for await (const body of readStageRows(
        ctx.bucket,
        RECORDS_STAGE,
        scope,
        'record_bodies',
        BRecordBodySchema,
      )) {
        rows.push({ body_key: body.source_key, as_of: body.as_of, built_at: meta.finished_at });
      }
    } catch (error) {
      if (
        !(error instanceof StageOutputMismatchError) &&
        !(error instanceof StageOutputMissingError) &&
        !(error instanceof NdjsonLineError)
      ) {
        throw error;
      }
      ctx.log.warn('coverage.records_unreadable', { scope });
      continue;
    }
    out.set(scope, rows);
  }
  return out;
}
const CRAWL_WINDOW_DAYS = 7;

function dayBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00.000Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

/** True when the state has a change file of a day from `since` on. */
async function hasChangeFiles(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
  since: string,
): Promise<boolean> {
  const prefix = changeEventKeys.statePrefix(state);
  for await (const info of ctx.bucket.list(prefix)) {
    const day = info.key.slice(prefix.length, prefix.length + 10);
    if (day >= since && info.key.endsWith('.ndjson.gz')) return true;
  }
  return false;
}

/**
 * The daily crawl's counts per state (D-945, PIPE-coverage-stats): from each state's
 * inventory, every crawl index file, the latest day's run reports and the last seven days of
 * change events. A count with nothing to read stays null ("not known yet").
 */
export async function crawlCoverage(
  ctx: RunContext,
  states: readonly string[],
): Promise<ReadonlyMap<string, CrawlCoverage>> {
  const rowsByState = new Map<string, Map<string, CrawlPage[]>>();
  for (const row of await readAllIndexRows(ctx.bucket)) {
    const bySite = rowsByState.get(row.state) ?? new Map<string, CrawlPage[]>();
    bySite.set(row.site_key, [...(bySite.get(row.site_key) ?? []), row]);
    rowsByState.set(row.state, bySite);
  }
  const reportDay = await latestReportDay(ctx.bucket, ctx.today);
  const reports = reportDay === null ? [] : await readCrawlReports(ctx.bucket, reportDay);
  const since = dayBefore(ctx.today, CRAWL_WINDOW_DAYS - 1);
  const out = new Map<string, CrawlCoverage>();
  for (const state of states) {
    const inventory = await readInventory(ctx.bucket, state);
    let sites: CrawlCoverage['sites'] = null;
    if (inventory !== null) {
      const counts = Object.fromEntries(
        CRAWL_CATEGORIES.map((category) => [category, 0]),
      ) as Record<(typeof CRAWL_CATEGORIES)[number], number>;
      for (const site of inventory) counts[site.category] += 1;
      sites = counts;
    }
    const bySite = rowsByState.get(state);
    const siteRows = bySite === undefined ? null : [...bySite.values()];
    let refused: CrawlCoverage['sites_refused'] = null;
    for (const report of reports) {
      const entry = report.states[state];
      if (entry === undefined) continue;
      const sum: Record<(typeof SITE_REFUSALS)[number], number> = {
        robots: 0,
        terms: 0,
        blocked: 0,
        robots_unavailable: 0,
        ...refused,
      };
      for (const reason of SITE_REFUSALS) {
        sum[reason] += entry.refused_sites[reason];
      }
      refused = sum;
    }
    let changed: number | null = null;
    if (await hasChangeFiles(ctx, state, since)) {
      changed = 0;
      for await (const event of readChangeEvents(ctx, state, since)) {
        if (event.kind === 'changed') changed += 1;
      }
    }
    out.set(state, {
      sites,
      sites_checked_on_day:
        siteRows === null
          ? null
          : siteRows.filter((rows) =>
              rows.some((row) => row.checked_at?.slice(0, 10) === ctx.today),
            ).length,
      sites_refused: refused,
      sites_unreachable_7_days:
        siteRows === null
          ? null
          : siteRows.filter((rows) => siteUnreachable(rows, ctx.today)).length,
      changed_pages_7_days: changed,
    });
  }
  return out;
}

function* stateFreshnessRows(state: string, rows: AssembledRows): Generator<FreshnessRow> {
  for (const table of FRESHNESS_TABLES) {
    for (const row of rows[table]) yield freshnessRow(table, state, row);
  }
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
  const windowOpen = rows.filing_tracks.some((track) => {
    const opensOn = effectiveOpeningDate(track);
    return (
      opensOn !== null &&
      track.closes_on !== null &&
      opensOn <= ctx.today &&
      ctx.today <= track.closes_on
    );
  });
  const windowOpenStates = new Set(windowOpen ? [state] : []);
  for (const row of staleFieldCounts(stateFreshnessRows(state, rows), ctx.now, {
    windowOpenStates,
  })) {
    counts[row.family] = { fields: row.fields, past_target: row.past_target };
  }
  return counts;
}

/** What the filing coverage reads besides the bundle inputs. */
export type FilingCoverageInputs = {
  /** data/sources.yaml. */
  readonly sources: readonly SourceEntry[];
  /** data/snapshot-sources.yaml. */
  readonly snapshotSources: readonly SnapshotSource[];
  /** The hosts `pipeline-state/hosts.json` marks `blocked_from_ci`. */
  readonly blockedFromCi: ReadonlySet<string>;
  /** The registered filing adapters' ids and states (`US` for a national one). */
  readonly adapters: readonly { readonly id: string; readonly state: string }[];
  /** The ids of the registered finance adapters. */
  readonly financeIds: ReadonlySet<string>;
  /** The failure records of the national sources, under `stage-out/s08-filings/US/`. */
  readonly nationalFailures: readonly SourceFailure[];
  /** The ids registered by a table configuration (PIPE-filings, D-945). */
  readonly tableIds?: ReadonlySet<string>;
  /** The jurisdiction of each county or city adapter (a table configuration's). */
  readonly jurisdictions?: ReadonlyMap<string, string>;
  /** The filing windows open at the bundle's build time; absent when not read. */
  readonly open?: OpenWindows;
};

/** The state of a national source. */
const NATIONAL = 'US';

/** The statewide candidate list of each pilot state, the coverage's `filing_adapter`. */
const STATEWIDE_LISTS: Readonly<Record<string, string>> = Object.freeze({
  LA: 'la-sos',
  NC: 'nc-sbe',
  TX: 'tx-sos',
  VA: 'va-elections',
  WA: 'wa-sos',
});

/** The states with a results export (PIPE-results-state). */
const RESULTS_EXPORT_STATES: ReadonlySet<string> = new Set(['NC', 'WA', 'LA', 'VA']);

const FAILURE_FILE = /^_failed-[A-Za-z0-9-]{1,64}\.json$/;

/** Use the same offices, elections and tracks being published. Reading live stage files
 * again could mix calendar generations and would download every state a second time. */
export async function bundleWindows(
  scopes: readonly {
    state: string;
    rows: Pick<AssembledRows, 'elections' | 'offices' | 'filing_tracks'>;
  }[],
  now: Date,
): Promise<OpenWindows> {
  const zones = await loadTimezoneRegister();
  const open: OpenWindows = { states: new Set(), jurisdictions: new Set() };
  for (const { state, rows } of scopes) {
    if (state === NATIONAL || !rows.filing_tracks.length) continue;
    const elections = new Map(rows.elections.map((e) => [e.source_key, e]));
    const windows = windowsFromTracks(
      state,
      rows.filing_tracks.flatMap((track) => {
        const election = elections.get(track.election_key);
        return election
          ? [
              {
                officeSlug: election.office_key,
                electionDate: election.election_date,
                opensOn: track.opens_on,
                closesOn: track.closes_on,
                petitionOpens: track.petition_opens,
                ...(track.opening_basis !== undefined ? { openingBasis: track.opening_basis } : {}),
              },
            ]
          : [];
      }),
      rows.offices.map((o) => ({ slug: o.slug, jurisdictionKey: o.jurisdiction_key })),
    );
    const current = openAmong(windows, now, (code) => zoneForState(zones, code));
    for (const unit of current.jurisdictions) open.jurisdictions.add(unit);
    for (const code of current.states) open.states.add(code);
  }
  return open;
}

/** Reads the registers and records the filing coverage needs. */
export async function loadFilingCoverageInputs(
  ctx: RunContext,
  adapters: readonly { readonly id: string; readonly state: string }[],
  open?: OpenWindows,
): Promise<FilingCoverageInputs> {
  const registry = new HostRegistry(ctx.bucket);
  await registry.load();
  const prefix = bucketKeys.stageMeta(FILINGS_STAGE, NATIONAL).slice(0, -'_meta.json'.length);
  const keys: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    if (FAILURE_FILE.test(info.key.slice(prefix.length))) keys.push(info.key);
  }
  const nationalFailures: SourceFailure[] = [];
  for (const key of keys.sort(byteOrder)) {
    const failure = await ctx.bucket.readIndexFile(key, SourceFailureSchema);
    if (failure !== null) nationalFailures.push(failure);
  }
  // Each table configuration is an adapter too (PIPE-filings, PIPE-coverage-report).
  const tables = await loadTableAdapterConfigs();
  const listed = new Set(adapters.map((adapter) => adapter.id));
  const jurisdictions = new Map<string, string>();
  for (const config of tables) {
    const key = config.jurisdiction_key;
    if (key !== null && key !== `state:${config.state}`) jurisdictions.set(config.source, key);
  }
  return {
    sources: await loadSources(),
    snapshotSources: await loadSnapshotSources(),
    blockedFromCi: new Set(registry.blockedHosts()),
    adapters: [
      ...adapters.map((adapter) => ({ id: adapter.id, state: adapter.state })),
      ...tables
        .filter((config) => !listed.has(config.source))
        .map((config) => ({ id: config.source, state: config.state })),
    ],
    financeIds: new Set([
      ...FINANCE_ADAPTERS.map((entry) => entry.adapter.id),
      ...FINANCE_REGISTRATION_IDS,
    ]),
    nationalFailures,
    tableIds: new Set(tables.map((config) => config.source)),
    jurisdictions,
    open: open ?? (await openWindows(ctx, ctx.now)),
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The host an archiver entry's recipe requests first, or null for a marker. */
function recipeHost(entry: SnapshotSource): string | null {
  const { recipe } = entry;
  switch (recipe.kind) {
    case 'get':
      return hostOf(recipe.url);
    case 'discover_get':
      return hostOf(recipe.page);
    case 'playwright_export':
      return hostOf(recipe.url);
    case 'collect':
      // A collect recipe names its pages in code (PIPE-collect), not in the register.
      return null;
  }
}

type FilingAdapterEntry = StateStats['filing_adapters'][number];

/**
 * The state's `filing_adapters` (every list source: the registered adapters of the state and the
 * national ones, each `adapter: none` entry with its reason, and the statewide list when it has
 * no adapter), the hosts its sources add to `blocked_hosts`, and its `filing_adapter`.
 */
function filingCoverageOf(
  input: StateInputs,
  register: FilingCoverageInputs,
): {
  entries: FilingAdapterEntry[];
  hosts: string[];
  statewide: StateStats['filing_adapter'] | null;
} {
  const state = input.state;
  const byId = new Map(register.sources.map((entry) => [entry.id, entry]));
  const snapshotIds = new Set(
    register.snapshotSources.filter((entry) => entry.state === state).map((e) => e.source),
  );
  // Whether the list's jurisdiction (a county or city adapter's, else the state's) has an
  // open filing window; null for a national source or when the windows were not read.
  const windowOpen = (id: string, national: boolean): boolean | null => {
    if (national || register.open === undefined) return null;
    const jurisdiction = register.jurisdictions?.get(id);
    return jurisdiction === undefined
      ? register.open.states.has(state)
      : register.open.jurisdictions.has(jurisdiction);
  };
  const notRead = (id: string): 'snapshot' | 'none' => (snapshotIds.has(id) ? 'snapshot' : 'none');
  const stateOf = (entry: SourceEntry): string | null =>
    entry.state ?? register.adapters.find((adapter) => adapter.id === entry.id)?.state ?? null;
  const entries = new Map<string, FilingAdapterEntry>();
  for (const adapter of register.adapters) {
    if (adapter.state !== state && adapter.state !== NATIONAL) continue;
    const national = adapter.state === NATIONAL;
    const snapshot = input.filings?.sources.find((s) => s.snapshot.source === adapter.id)?.snapshot;
    const failures = national ? register.nationalFailures : (input.filings?.failures ?? []);
    const newest = failures
      .filter((failure) => failure.source === adapter.id)
      .sort((a, b) => byteOrder(b.attempted_at, a.attempted_at))[0];
    const newer =
      newest !== undefined && (snapshot === undefined || newest.attempted_at > snapshot.fetched_at);
    const county = byId.get(adapter.id)?.county_geoid ?? null;
    entries.set(adapter.id, {
      id: adapter.id,
      scope: national
        ? 'federal'
        : register.financeIds.has(adapter.id)
          ? 'finance'
          : county === null
            ? 'state'
            : 'county',
      status: 'adapter',
      reason: newer ? newest.reason : null,
      county_geoid: county,
      list: register.tableIds?.has(adapter.id) === true ? 'table' : 'adapter',
      window_open: windowOpen(adapter.id, national),
      last_full_at: snapshot?.fetched_at ?? null,
    });
  }
  for (const entry of register.sources) {
    if (entry.adapter !== 'none' || stateOf(entry) !== state || entries.has(entry.id)) continue;
    entries.set(entry.id, {
      id: entry.id,
      scope: entry.county_geoid === undefined ? 'state' : 'county',
      status: 'none',
      reason: entry.reason ?? null,
      county_geoid: entry.county_geoid ?? null,
      list: notRead(entry.id),
      window_open: windowOpen(entry.id, false),
      last_full_at: null,
    });
  }
  const statewideId = STATEWIDE_LISTS[state];
  if (statewideId !== undefined && byId.has(statewideId) && !entries.has(statewideId)) {
    entries.set(statewideId, {
      id: statewideId,
      scope: 'state',
      status: 'none',
      reason: 'no_adapter',
      county_geoid: null,
      list: notRead(statewideId),
      window_open: windowOpen(statewideId, false),
      last_full_at: null,
    });
  }
  // A list archived by the snapshot archiver that no adapter reads (PIPE-snapshot-archiver, PIPE-coverage-report).
  for (const id of snapshotIds) {
    if (entries.has(id)) continue;
    const county = byId.get(id)?.county_geoid ?? null;
    entries.set(id, {
      id,
      scope: county === null ? 'state' : 'county',
      status: 'none',
      reason: 'snapshot_only',
      county_geoid: county,
      list: 'snapshot',
      window_open: windowOpen(id, false),
      last_full_at: null,
    });
  }
  const list = [...entries.values()].sort((a, b) => byteOrder(a.id, b.id));

  const hosts = new Set<string>();
  for (const entry of register.sources) {
    const of = stateOf(entry);
    if (of !== state && of !== NATIONAL) continue;
    for (const host of sourceHosts(entry)) {
      if (register.blockedFromCi.has(host)) hosts.add(host);
    }
  }
  for (const entry of register.snapshotSources) {
    const host = entry.state === state && entry.blocked === true ? recipeHost(entry) : null;
    if (host !== null) hosts.add(host);
  }
  // A refusal of the owner's machine is recorded by its reason; robots.txt and an unreachable
  // day are not blocks (D-326).
  for (const item of list) {
    const url = byId.get(item.id)?.url;
    const host = item.reason === 'challenge' && url !== undefined ? hostOf(url) : null;
    if (item.status === 'adapter' && host !== null) hosts.add(host);
  }
  const statewideEntry = statewideId === undefined ? undefined : entries.get(statewideId);
  return {
    entries: list,
    hosts: [...hosts],
    statewide:
      statewideEntry === undefined
        ? null
        : { id: statewideEntry.id, status: statewideEntry.status, reason: statewideEntry.reason },
  };
}

const ResultsExportDetailSchema = z.object({
  source: z.string(),
  status: z.enum(['loaded', 'robots', 'none']),
  dates: n,
  mapped: n,
  unmapped: n,
});

/** The `results_export` of an export state from its `results_export:<ST>` check; else null. */
function resultsExportOf(state: string, meta: StageMeta | null): StateStats['results_export'] {
  if (!RESULTS_EXPORT_STATES.has(state)) return null;
  const detail = meta?.checks.find((check) => check.name === `results_export:${state}`)?.detail;
  if (detail === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(detail);
  } catch {
    return null;
  }
  const parsed = ResultsExportDetailSchema.safeParse(value);
  if (!parsed.success) return null;
  const { source, status, dates, mapped, unmapped } = parsed.data;
  return { source, status, dates, mapped, unmapped };
}

/**
 * The results source of an office type (PIPE-coverage-stats, D-322): `estimate` when no office of
 * the type has a row; `medsl` or `state_export` when every office has a row and every row is of
 * that source; `mixed` otherwise.
 */
function resultsSourceOf(
  slugs: readonly string[],
  rowsByOffice: ReadonlyMap<string, readonly BResult[]>,
  resultsHosts: ReadonlySet<string>,
): ByOfficeType['results_source'] {
  let withRows = 0;
  let medsl = false;
  let exported = false;
  for (const slug of slugs) {
    const rows = rowsByOffice.get(slug) ?? [];
    if (rows.length > 0) withRows += 1;
    for (const row of rows) {
      if (isStateExportRow(row, resultsHosts)) exported = true;
      else medsl = true;
    }
  }
  if (withRows === 0) return 'estimate';
  if (withRows < slugs.length || (medsl && exported)) return 'mixed';
  return exported ? 'state_export' : 'medsl';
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

/** The party counters of PIPE-coverage-stats (D-944), each written to `reported` under its own name. */
export const PARTY_COUNTERS = [
  'party_known',
  'party_nonpartisan_office',
  'party_two_sources',
  'party_conflict',
  'party_unknown',
] as const;
type PartyCounter = (typeof PARTY_COUNTERS)[number];

/**
 * The party counters over a state's current holders (`until` null), one count per holder row: a
 * holder of an office whose `partisan` is false counts `party_nonpartisan_office`; any other holder
 * counts `party_known` when the person's party is set and `party_unknown` otherwise. Every holder
 * whose person's party proof names a second source counts `party_two_sources`, and one whose proof
 * keeps another source's value counts `party_conflict`.
 */
export function partyCounts(
  rows: Pick<AssembledRows, 'offices' | 'people' | 'officeholders'>,
): Record<PartyCounter, number> {
  const counts = Object.fromEntries(PARTY_COUNTERS.map((name) => [name, 0])) as Record<
    PartyCounter,
    number
  >;
  const offices = new Map(rows.offices.map((office) => [office.source_key, office]));
  const people = new Map(rows.people.map((person) => [person.source_key, person]));
  for (const holder of rows.officeholders) {
    if (holder.until !== null) continue;
    const person = people.get(holder.person_key);
    const party = person?.party ?? null;
    if (offices.get(holder.office_key)?.partisan === false) counts.party_nonpartisan_office += 1;
    else if (party !== null) counts.party_known += 1;
    else counts.party_unknown += 1;
    const proof = party === null ? undefined : person?.field_meta?.party;
    if (proof?.second_source_url !== undefined) counts.party_two_sources += 1;
    if ((proof?.conflict?.length ?? 0) > 0) counts.party_conflict += 1;
  }
  return counts;
}

/**
 * The party counters broken down by office type over a state's current holders (`until` null) and
 * offices (`partisan_law_missing`).
 */
export function partyCountsByOfficeType(
  rows: Pick<AssembledRows, 'offices' | 'people' | 'officeholders'>,
): Record<string, Record<PartyCounter | 'partisan_law_missing', number>> {
  const result: Record<string, Record<PartyCounter | 'partisan_law_missing', number>> = {};
  const entryOf = (type: string): Record<PartyCounter | 'partisan_law_missing', number> =>
    (result[type] ??= {
      party_known: 0,
      party_nonpartisan_office: 0,
      party_two_sources: 0,
      party_conflict: 0,
      party_unknown: 0,
      partisan_law_missing: 0,
    });
  const offices = new Map(rows.offices.map((office) => [office.source_key, office]));
  for (const office of rows.offices) {
    const entry = entryOf(office.office_type_id);
    if (office.partisan === null) entry.partisan_law_missing += 1;
  }
  const people = new Map(rows.people.map((person) => [person.source_key, person]));
  for (const holder of rows.officeholders) {
    if (holder.until !== null) continue;
    const office = offices.get(holder.office_key);
    if (office === undefined) continue;
    const entry = entryOf(office.office_type_id);
    const person = people.get(holder.person_key);
    const party = person?.party ?? null;
    if (office.partisan === false) entry.party_nonpartisan_office += 1;
    else if (party !== null) entry.party_known += 1;
    else entry.party_unknown += 1;
    const proof = party === null ? undefined : person?.field_meta?.party;
    if (proof?.second_source_url !== undefined) entry.party_two_sources += 1;
    if ((proof?.conflict?.length ?? 0) > 0) entry.party_conflict += 1;
  }
  return result;
}

/**
 * Stage 1's voting district counters (PIPE-precincts), reported under their own names as every
 * other stage 1 counter is; with them the bundle's own `precinct_offices`.
 */
export const VTD_COUNTERS = [
  'vtd:actual',
  'vtd:pseudo',
  'vtd:counties_all_actual',
  'vtd:invalid_code_features',
  'vtd:invalid_code_blocks',
  'vtd:counties_with_invalid_codes',
  'vtd:vest_agree',
  'vtd:vest_differ',
] as const;
export const PRECINCT_OFFICES = 'precinct_offices';

/**
 * The bundle's precinct committee offices on voting districts of a state, for a state whose stage 1
 * read voting districts or whose rows hold such offices; null for every other state.
 */
export function precinctOffices(
  rows: Pick<AssembledRows, 'offices'>,
  base: readonly { readonly name: string }[],
): number | null {
  const count = rows.offices.filter(isPrecinctOffice).length;
  const read = base.some((row) => (VTD_COUNTERS as readonly string[]).includes(row.name));
  return count > 0 || read ? count : null;
}

/** The jurisdiction kinds whose budget PIPE-budgets computes: the local units of the listing. */
const LOCAL_KINDS: ReadonlySet<string> = new Set([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
]);

/** The `budgets` block of a state's rows. */
export function budgetCounts(
  rows: Pick<AssembledRows, 'jurisdictions'>,
): z.infer<typeof BudgetCoverageSchema> {
  const counts = { units: 0, with_budget: 0, computed: 0, school_file: 0, conflicts: 0 };
  for (const row of rows.jurisdictions) {
    if (!LOCAL_KINDS.has(row.kind)) continue;
    counts.units += 1;
    if (row.budget_cents === null) continue;
    counts.with_budget += 1;
    const proof = row.field_meta['budget_cents'];
    if (proof?.rule_citation !== undefined) counts.computed += 1;
    else counts.school_file += 1;
    if ((proof?.conflict?.length ?? 0) > 0) counts.conflicts += 1;
  }
  return counts;
}

const REGISTRATION_CONFLICT = 'registration_conflict';

/** The `registration` block of a state's rows and its registration stage's counters. */
export function registrationCounts(
  rows: Pick<AssembledRows, 'district_registrations'>,
  coverage: readonly { readonly name: string; readonly value: number }[],
): z.infer<typeof RegistrationCoverageSchema> {
  const list = rows.district_registrations ?? [];
  return {
    districts: new Set(list.map((row) => row.district_key)).size,
    eavs: list.filter((row) => row.basis === 'eavs').length,
    state_statistics: list.filter((row) => row.basis === 'state_statistics').length,
    conflicts: coverage.find((row) => row.name === REGISTRATION_CONFLICT)?.value ?? 0,
  };
}

function templateStatus(input: StateInputs, hasFile: boolean): StateStats['template'] {
  if (!hasFile) return 'none';
  const { meta, failure, output } = input.templates;
  if (meta === null || output === null) return 'invalid';
  return failure !== null && failure.finishedAt > meta.finished_at ? 'invalid' : 'valid';
}

/** Party committee office types counted apart from public scorecard sums. */
export const PARTY_COMMITTEE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-committee',
  'party-precinct-committee',
]);

/** Office types whose statutory electorate is restricted to members rather than general voters. */
const MEMBER_ELECTED_OFFICE_TYPES: ReadonlySet<string> = new Set(['coop-board', 'pension-board']);

const LEAD_FIELD_META_KEYS = ['unit_lead', 'body_lead', 'office_lead'] as const;

/** True when an office type is a political party committee counted apart from public scorecard sums. */
export function isPartyCommitteeOfficeType(officeTypeId: string): boolean {
  return PARTY_COMMITTEE_OFFICE_TYPES.has(officeTypeId);
}

export type SeatCounts = {
  seats_with_person: number;
  seats_with_address: number;
  seats_with_neither: number;
  seats_on_hold: number;
};

/**
 * Counts seats per office type under the named-seat counting rule:
 * - Limited-electorate seats (`isLimitedElectorate` / `chosen_by_landowners`) are counted strictly
 *   apart in `seats_on_hold` and excluded from the 3-way public totals.
 * - `seats_with_person` counts verified current holders (`until === null`), capped at `office.seats`,
 *   and NEVER counts a URL or lead as a named seat.
 * - Remaining unnamed seats go to `seats_with_address` when the office, body, or unit has an unread
 *   address (`body_page_url`, `contact_url`, jurisdiction `website`, or `unit_lead`/`body_lead`/`office_lead`),
 *   and to `seats_with_neither` otherwise.
 */
export function seatCountsByOfficeType(
  rows: Pick<AssembledRows, 'offices' | 'officeholders' | 'jurisdictions'>,
  opts: {
    readonly unreadLeads?: readonly UnreadAddressLead[];
    readonly officeElectorates?: ReadonlyMap<string, TemplateElectorate | WireElectorate>;
    readonly templateElectorateBySlug?: ReadonlyMap<string, TemplateElectorate>;
  } = {},
): Record<string, SeatCounts> {
  const result: Record<string, SeatCounts> = {};
  const entryOf = (type: string): SeatCounts =>
    (result[type] ??= {
      seats_with_person: 0,
      seats_with_address: 0,
      seats_with_neither: 0,
      seats_on_hold: 0,
    });

  const jurisdictionWebsiteByKey = new Map<string, boolean>();
  for (const unit of rows.jurisdictions) {
    if (unit.website !== null && unit.website.trim() !== '') {
      jurisdictionWebsiteByKey.set(unit.source_key, true);
    }
  }

  const currentHoldersByOffice = new Map<string, number>();
  for (const holder of rows.officeholders) {
    if (holder.until !== null) continue;
    currentHoldersByOffice.set(
      holder.office_key,
      (currentHoldersByOffice.get(holder.office_key) ?? 0) + 1,
    );
  }

  const leadOfficeKeys = new Set<string>();
  const leadUnitKeys = new Set<string>();
  for (const lead of opts.unreadLeads ?? []) {
    if (lead.url.trim() === '') continue;
    if (
      lead.office_key !== undefined &&
      lead.office_key !== null &&
      lead.office_key.trim() !== ''
    ) {
      leadOfficeKeys.add(lead.office_key);
    }
    if (
      lead.jurisdiction_key !== undefined &&
      lead.jurisdiction_key !== null &&
      lead.jurisdiction_key.trim() !== ''
    ) {
      leadUnitKeys.add(lead.jurisdiction_key);
    }
  }

  for (const office of rows.offices) {
    const entry = entryOf(office.office_type_id);
    const totalSeats = office.seats;

    const declaredElectorate =
      opts.officeElectorates?.get(office.slug) ??
      opts.officeElectorates?.get(office.source_key) ??
      opts.templateElectorateBySlug?.get(office.slug) ??
      opts.officeElectorates?.get(office.office_type_id) ??
      (MEMBER_ELECTED_OFFICE_TYPES.has(office.office_type_id) ? ('members' as const) : undefined);

    let onHoldSeats = 0;
    if (declaredElectorate !== undefined && isLimitedElectorate(declaredElectorate)) {
      onHoldSeats = totalSeats;
    } else if (office.unnamed_seats != null) {
      const landownerEntries = office.unnamed_seats.filter(
        (item) => item.reason === 'chosen_by_landowners',
      );
      if (landownerEntries.length > 0) {
        const sumLandowner = landownerEntries.reduce((sum, item) => sum + item.seats, 0);
        onHoldSeats = Math.min(totalSeats, sumLandowner);
      }
    }

    const activeSeats = Math.max(0, totalSeats - onHoldSeats);
    const currentHolders = currentHoldersByOffice.get(office.source_key) ?? 0;
    const namedSeats = Math.min(activeSeats, currentHolders);
    const unnamedSeats = Math.max(0, activeSeats - namedSeats);

    const hasAddress =
      (office.body_page_url !== undefined &&
        office.body_page_url !== null &&
        office.body_page_url.trim() !== '') ||
      (office.contact_url !== undefined &&
        office.contact_url !== null &&
        office.contact_url.trim() !== '') ||
      jurisdictionWebsiteByKey.get(office.jurisdiction_key) === true ||
      leadOfficeKeys.has(office.source_key) ||
      leadOfficeKeys.has(office.slug) ||
      leadUnitKeys.has(office.jurisdiction_key) ||
      LEAD_FIELD_META_KEYS.some((key) => office.field_meta[key] !== undefined);

    entry.seats_on_hold += onHoldSeats;
    entry.seats_with_person += namedSeats;
    if (hasAddress) {
      entry.seats_with_address += unnamedSeats;
    } else {
      entry.seats_with_neither += unnamedSeats;
    }
  }

  return result;
}

export type StateSeatSummary = {
  readonly public: SeatCounts;
  readonly party: SeatCounts;
  readonly hasSeatCounts: boolean;
};

/**
 * Sums a state's seat counters across public office types (excluding party committees, with
 * `seats_on_hold` kept strictly apart from the 3-way public totals) and party committees separately.
 */
export function summarizeStateSeatCoverage(
  byOfficeType: Readonly<Record<string, ByOfficeType>>,
): StateSeatSummary {
  const pub: SeatCounts = {
    seats_with_person: 0,
    seats_with_address: 0,
    seats_with_neither: 0,
    seats_on_hold: 0,
  };
  const party: SeatCounts = {
    seats_with_person: 0,
    seats_with_address: 0,
    seats_with_neither: 0,
    seats_on_hold: 0,
  };
  let hasSeatCounts = false;
  for (const [officeTypeId, stats] of Object.entries(byOfficeType)) {
    if (
      stats.seats_with_person !== undefined ||
      stats.seats_with_address !== undefined ||
      stats.seats_with_neither !== undefined ||
      stats.seats_on_hold !== undefined
    ) {
      hasSeatCounts = true;
    }
    const target = isPartyCommitteeOfficeType(officeTypeId) ? party : pub;
    target.seats_with_person += stats.seats_with_person ?? 0;
    target.seats_with_address += stats.seats_with_address ?? 0;
    target.seats_with_neither += stats.seats_with_neither ?? 0;
    target.seats_on_hold += stats.seats_on_hold ?? 0;
  }
  return { public: pub, party, hasSeatCounts };
}

function templateElectoratesFor(input: StateInputs): Map<string, TemplateElectorate> {
  const out = new Map<string, TemplateElectorate>();
  const templateOffices = (
    input.templates.output as
      | {
          readonly template?: {
            readonly offices?: readonly {
              readonly key: string;
              readonly electorate?: { readonly value: TemplateElectorate };
            }[];
          };
        }
      | null
      | undefined
  )?.template?.offices;
  if (templateOffices === undefined) return out;
  const electorateByTemplateKey = new Map<string, TemplateElectorate>();
  for (const officeEntry of templateOffices) {
    if (officeEntry.electorate !== undefined) {
      electorateByTemplateKey.set(officeEntry.key, officeEntry.electorate.value);
    }
  }
  if (electorateByTemplateKey.size === 0) return out;
  for (const ref of input.expand.office_refs) {
    if (ref.template_key === null) continue;
    const electorate = electorateByTemplateKey.get(ref.template_key);
    if (electorate !== undefined) out.set(ref.slug, electorate);
  }
  return out;
}

/** Row-derived per-state coverage metrics that can be extracted before releasing a state's rows. */
export type StateRowCoverage = {
  readonly units: StateStats['units'];
  readonly units_website_valid: number;
  readonly districts: StateStats['districts'];
  readonly offices: StateStats['offices'];
  readonly by_office_type: StateStats['by_office_type'];
  readonly results_source_with_sources: Readonly<Record<string, ByOfficeType['results_source']>>;
  readonly party_counts: ReturnType<typeof partyCounts>;
  readonly precinct_offices: number | null;
  readonly freshness: StateStats['freshness'];
  readonly budgets: ReturnType<typeof budgetCounts>;
  readonly registration: ReturnType<typeof registrationCounts>;
};

/**
 * Extracts all row-derived coverage metrics for one state into a compact summary (~2 KB) so the
 * caller can release the state's heavy row arrays while preserving byte-identical `coverageStats`.
 */
export function extractStateRowCoverage(
  input: StateInputs,
  rows: AssembledRows,
  opts: {
    readonly now: Date;
    readonly today: string;
    readonly sources?: readonly SourceEntry[];
    readonly unreadLeads?: readonly UnreadAddressLead[];
    readonly officeElectorates?: ReadonlyMap<string, TemplateElectorate | WireElectorate>;
  },
): StateRowCoverage {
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
    if (row.kind !== 'state' && row.kind !== 'nation') units[row.kind] += 1;
  }
  const districts = { exact: 0, parent_fallback: 0, county_approx: 0 };
  for (const row of rows.districts) districts[row.geometry_quality] += 1;

  const electionDates = new Map(rows.elections.map((e) => [e.source_key, e]));
  const deadlineOffices = new Set<string>();
  for (const track of rows.filing_tracks) {
    const election = electionDates.get(track.election_key);
    if (
      track.closes_on !== null &&
      election !== undefined &&
      election.election_date >= opts.today
    ) {
      deadlineOffices.add(election.office_key);
    }
  }
  const rowsByOffice = new Map<string, BResult[]>();
  for (const row of rows.results) {
    const list = rowsByOffice.get(row.office_key) ?? [];
    list.push(row);
    rowsByOffice.set(row.office_key, list);
  }
  const partyByType = partyCountsByOfficeType(rows);
  const templateElectorateBySlug = templateElectoratesFor(input);
  const seatsByType = seatCountsByOfficeType(rows, {
    ...(opts.unreadLeads !== undefined ? { unreadLeads: opts.unreadLeads } : {}),
    ...(opts.officeElectorates !== undefined ? { officeElectorates: opts.officeElectorates } : {}),
    templateElectorateBySlug,
  });
  const typeOffices = new Map<string, string[]>();
  const byType: StateStats['by_office_type'] = {};
  for (const office of rows.offices) {
    const slugs = typeOffices.get(office.office_type_id) ?? [];
    slugs.push(office.slug);
    typeOffices.set(office.office_type_id, slugs);
    const typeParty = partyByType[office.office_type_id];
    const typeSeats = seatsByType[office.office_type_id];
    const entry = (byType[office.office_type_id] ??= {
      offices: 0,
      pay_known: 0,
      deadline_known: 0,
      fee_known: 0,
      signatures_known: 0,
      where_known: 0,
      results_source: 'estimate',
      confidence: { high: 0, medium: 0, low: 0 },
      pay_max_known: 0,
      benefits_known: 0,
      full_time_known: 0,
      pay_high: 0,
      party_known: typeParty?.party_known ?? 0,
      party_nonpartisan_office: typeParty?.party_nonpartisan_office ?? 0,
      party_unknown: typeParty?.party_unknown ?? 0,
      party_two_sources: typeParty?.party_two_sources ?? 0,
      party_conflict: typeParty?.party_conflict ?? 0,
      partisan_law_missing: typeParty?.partisan_law_missing ?? 0,
      seats_with_person: typeSeats?.seats_with_person ?? 0,
      seats_with_address: typeSeats?.seats_with_address ?? 0,
      seats_with_neither: typeSeats?.seats_with_neither ?? 0,
      seats_on_hold: typeSeats?.seats_on_hold ?? 0,
    });
    entry.offices += 1;
    if (office.pay_annual_cents !== null || office.pay_amount_cents !== null) entry.pay_known += 1;
    if (office.pay_max_cents !== null) entry.pay_max_known = (entry.pay_max_known ?? 0) + 1;
    if ((office.pay_min_cents ?? null) !== null) {
      entry.pay_min_known = (entry.pay_min_known ?? 0) + 1;
    }
    if (office.benefits !== null) entry.benefits_known = (entry.benefits_known ?? 0) + 1;
    if (office.full_time !== null) entry.full_time_known = (entry.full_time_known ?? 0) + 1;
    if (office.field_meta['pay_amount_cents']?.confidence === 'high') {
      entry.pay_high = (entry.pay_high ?? 0) + 1;
    }
    if (deadlineOffices.has(office.source_key)) entry.deadline_known += 1;
    if (office.filing_fee_cents !== null) entry.fee_known += 1;
    if (office.signatures_required !== null) entry.signatures_known += 1;
    if (office.where_to_file !== null) entry.where_known += 1;
    for (const field of ACT_ON_OFFICE_FIELDS) {
      const meta = office.field_meta[field];
      if (meta !== undefined) entry.confidence[meta.confidence] += 1;
    }
  }

  const emptyHosts = new Set<string>();
  const resultsHosts = new Set(
    (opts.sources ?? []).filter((entry) => entry.results_host).flatMap(sourceHosts),
  );
  const resultsSourceWithSources: Record<string, ByOfficeType['results_source']> = {};
  for (const [type, slugs] of typeOffices) {
    const entry = byType[type];
    if (entry === undefined) continue;
    entry.results_source = resultsSourceOf(slugs, rowsByOffice, emptyHosts);
    resultsSourceWithSources[type] = resultsSourceOf(slugs, rowsByOffice, resultsHosts);
  }

  return {
    units,
    units_website_valid: rows.jurisdictions.filter(
      (row) => row.source_key.startsWith('census:') && row.website !== null,
    ).length,
    districts,
    offices: {
      total: rows.offices.length,
      placeholder: rows.offices.filter((office) => office.placeholder).length,
    },
    by_office_type: byType,
    results_source_with_sources: resultsSourceWithSources,
    party_counts: partyCounts(rows),
    precinct_offices: precinctOffices(rows, input.base.coverage),
    freshness: freshnessCounts(input.state, rows, opts as CoverageInput),
    budgets: budgetCounts(rows),
    registration: registrationCounts(rows, input.registration?.coverage ?? []),
  };
}

function stateStats(
  input: StateInputs,
  rows: AssembledRows,
  counts: Readonly<Record<string, number>>,
  ctx: CoverageInput,
): StateStats {
  const register = ctx.filingCoverage;
  const precomputed = ctx.precomputedRowCoverage?.get(input.state);
  const extracted =
    precomputed ??
    extractStateRowCoverage(input, rows, {
      now: ctx.now,
      today: ctx.today,
      ...(register !== undefined ? { sources: register.sources } : {}),
      ...(ctx.unreadLeads !== undefined ? { unreadLeads: ctx.unreadLeads } : {}),
      ...(ctx.officeElectorates !== undefined ? { officeElectorates: ctx.officeElectorates } : {}),
    });
  const byType: StateStats['by_office_type'] = {};
  for (const [type, entry] of Object.entries(extracted.by_office_type)) {
    byType[type] =
      register === undefined
        ? entry
        : {
            ...entry,
            results_source: extracted.results_source_with_sources[type] ?? entry.results_source,
          };
  }
  const filings = register === undefined ? null : filingCoverageOf(input, register);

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
    input.registration?.meta ?? null,
  ]) {
    reportChecks(reported, meta, ctx.blockingChecks);
  }
  for (const row of input.base.coverage) {
    if (!STAGE1_FIELDS.test(row.name)) keep(reported, row.name, row.value);
  }
  for (const [name, value] of Object.entries(counts)) keep(reported, name, value);
  // The bundle's own party counters replace any stage count of the same name.
  Object.assign(reported, extracted.party_counts);
  if (ctx.conflicts?.has(input.state)) reported['conflicts_measured'] = 1;
  if (extracted.precinct_offices !== null) reported[PRECINCT_OFFICES] = extracted.precinct_offices;

  return {
    units: extracted.units,
    units_with_website: input.fips === null ? 0 : (ctx.inputs.listingWebsites.get(input.fips) ?? 0),
    units_website_valid: extracted.units_website_valid,
    districts: extracted.districts,
    offices: extracted.offices,
    by_office_type: byType,
    template: templateStatus(input, ctx.templateStates.has(input.state)),
    rules: ctx.rules.get(input.state) ?? null,
    filing_adapter: filings?.statewide ??
      ctx.filingAdapters?.get(input.state) ?? {
        id: null,
        status: 'none',
        reason: 'no_adapter',
      },
    blocked_hosts: [...new Set([...input.blockedHosts, ...(filings?.hosts ?? [])])].sort(byteOrder),
    filing_adapters: filings?.entries ?? [],
    results_export: resultsExportOf(input.state, input.results?.meta ?? null),
    ai: {
      units_extracted: input.extraction?.unitsExtracted ?? 0,
      units_queued: input.extraction?.unitsQueued ?? 0,
      budget_exhausted: ctx.inputs.aiStopped ?? false,
    },
    quotes_ungrounded: input.templates.quotes.filter((quote) => !quote.grounded).length,
    reported,
    freshness: extracted.freshness,
    conflicts: ctx.conflicts?.get(input.state) ?? 0,
    ...(ctx.crawl === undefined ? {} : { crawl: ctx.crawl.get(input.state) ?? CRAWL_NOT_KNOWN }),
    ...(ctx.records === undefined ? {} : { records: [...(ctx.records.get(input.state) ?? [])] }),
    budgets: extracted.budgets,
    registration: extracted.registration,
  };
}

/** The coverage stats of a full bundle. */
export function coverageStats(input: CoverageInput): CoverageStats {
  const states: Record<string, StateStats> = {};
  // The nation (D-943) is counted under `US` like a state, with its counters `nation_offices`,
  // `elector_contests`, `elector_results` and `elector_conflicts` among those reported.
  const nation = input.inputs.nation ?? null;
  for (const state of [...input.inputs.states, ...(nation === null ? [] : [nation])]) {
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
