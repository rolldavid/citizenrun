// Stage 3b (PIPE-contest-inventory, D-942 O-B): the state's local contest inventory, built from the
// LOCAL rows of every MEDSL year the pipeline reads and the contests of every stored state results
// export, placed by the published rules of data/local-contests.yaml. A contest the rules do not
// place is listed with its reason, never guessed. Every run counts its groups per year. History mode
// (`--from <year>`) reads what any run reads: the inventory asks no source for anything, and a run
// that read from a year on would drop the older contests a scheduled run had placed.
import { BJurisdictionSchema, text } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import type { ParseContext } from '../filings/types.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { loadSlugRegistry } from '../lib/slug.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { readMedslLocalRows } from '../sources/medsl-local.ts';
import {
  MEDSL_YEARS,
  MedslFormatError,
  MedslHeaderError,
  loadMedslYear,
} from '../sources/medsl.ts';
import type { MedslYear, MedslYearSource } from '../sources/medsl.ts';
import { reviewedCedaReport } from '../sources/state-results/ca-ceda.ts';
import {
  isCountyScopedSource,
  kindFromSource,
  siteCountyFips,
} from '../sources/state-results/contest.ts';
import { placeNmContestForInventory } from '../sources/state-results/contest-maps/nm.ts';
import { STATE_RESULTS_SOURCES } from '../sources/state-results/index.ts';
import { listReadableExports, readTallies } from '../sources/state-results/store.ts';
import { ResultsFormatError } from '../sources/state-results/types.ts';
import type {
  ContestTally,
  StateResultsSource,
  StoredExport,
} from '../sources/state-results/types.ts';
import { InventoryRowSchema, buildInventory } from './contests/inventory.ts';
import type { ContestGroup, Unplaced } from './contests/inventory.ts';
import { unitIndex } from './contests/resolve.ts';
import type { UnitIndexEntry } from './contests/resolve.ts';
import { loadLocalContestRules } from './contests/rules.ts';
import type { LocalContestRule } from './contests/rules.ts';
import { medslKind } from './s07-results-aggregate.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

/** This stage reads no outside host of its own: MEDSL's module declares the datasets it opens. */
export const SOURCE_IDS = [] as const;

/** The names given to `writeRows` for each of the stage's files. */
export const S03_CONTESTS_FILES = Object.freeze({
  inventory: 'inventory',
  unplaced: 'unplaced',
} as const);

export const INVENTORY_VALID = 'inventory_valid';
export const INVENTORY_SHRINK = 'inventory_shrink';
export const CONTESTS_CHECK = 'contests';
export const S03_CONTESTS_BLOCKING_CHECKS = [INVENTORY_VALID, INVENTORY_SHRINK] as const;
export const INVENTORY_SHRINK_MAX_PCT = 10;
export const INVENTORY_SHRINK_MIN_ROWS = 10;
const MEDSL_YEAR_SET: ReadonlySet<number> = new Set(MEDSL_YEARS);

/** The counts of the non-blocking `contests` check, in the order its detail lists them. */
export const CONTESTS_COUNTS = [
  'groups',
  'placed',
  'no_rule',
  'unit_not_found',
  'unit_ambiguous',
  'label_unreadable',
  'no_template',
  'rows',
  'special_only',
  'kind_unknown',
  'medsl_years',
  'medsl_year_failed',
  'exports',
  'export_unreadable',
] as const;
export type ContestsCount = (typeof CONTESTS_COUNTS)[number];

/** A stage module that also runs in history mode (`--from <year>`). */
export type HistoryStageModule = StageModule & {
  /**
   * The same stage, also asking its sources for every archived election from 1 January of
   * `fromYear` on. Its output never holds less than the stage's own run would write.
   */
  readonly withFrom: (fromYear: number) => StageModule;
};

/** True for a stage module with a history mode. */
export function hasHistoryMode(module: StageModule): module is HistoryStageModule {
  return 'withFrom' in module && typeof module.withFrom === 'function';
}

/** One unplaced group, as `unplaced.ndjson.gz` holds it: no candidate name, no vote count. */
export const UnplacedRowSchema = z.strictObject({
  source: z.string().min(1).max(60),
  year: z.int().min(1900).max(2100),
  office_text: text(4000),
  district_text: z.string().max(400).nullable(),
  jurisdiction_text: z.string().max(400).nullable(),
  reason: z.enum(['no_rule', 'unit_not_found', 'unit_ambiguous', 'label_unreadable']),
  rows: z.int().min(1),
});
export type UnplacedRow = z.infer<typeof UnplacedRowSchema>;

/** An input the stage needs and the bucket does not hold; names the input, never a value. */
export class ContestsInputMissing extends Error {
  override readonly name = 'ContestsInputMissing';

  constructor(state: string, input: string) {
    super(`the contest inventory for ${state} has no ${input}`);
  }
}

export type S03ContestsDeps = {
  /** data/local-contests.yaml, checked. */
  readonly loadRules: () => Promise<readonly LocalContestRule[]>;
  readonly loadMedslYear: (
    ctx: RunContext,
    year: MedslYear,
    state: string,
  ) => Promise<MedslYearSource>;
  /** The state's PIPE-results-state sources, in list order. */
  readonly resultsSources: (state: string) => readonly StateResultsSource[];
  /** The state's units from stage 1's jurisdictions and the parsed listing. */
  readonly loadUnits: (ctx: RunContext, state: string) => Promise<readonly UnitIndexEntry[]>;
  /** True when the state has a complete stage 3 template output. */
  readonly hasTemplate: (ctx: RunContext, state: string) => Promise<boolean>;
  /** Inventory keys that already have a registered office page. */
  readonly loadExistingKeys?: (ctx: RunContext, state: string) => Promise<ReadonlySet<string>>;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function collapse(value: string | null): string | null {
  if (value === null) return null;
  const out = value.trim().replace(/\s+/g, ' ');
  return out === '' ? null : out;
}

/** Stage 1's units of the state: its jurisdictions, with each unit's county from the listing. */
async function stageOneUnits(ctx: RunContext, state: string): Promise<readonly UnitIndexEntry[]> {
  const jurisdictions = await loadStageRows(
    ctx,
    's01-base',
    state,
    'jurisdictions',
    BJurisdictionSchema,
  );
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  if (jurisdictions === null || meta === null) {
    throw new ContestsInputMissing(state, 'stage 1 output');
  }
  const wanted = new Set(
    jurisdictions.map((row) => row.census_id ?? row.source_key.slice('census:'.length)),
  );
  const listing = new Map<string, ParsedListingRow>();
  const edition = meta.datasets[LISTING_DATASET]?.edition;
  if (edition !== undefined) {
    for await (const row of readParsedListing(ctx, edition)) {
      if (wanted.has(row.pid6)) {
        listing.set(row.pid6, row);
      }
    }
  }
  return unitIndex(jurisdictions, listing);
}

async function existingInventoryKeys(ctx: RunContext, state: string): Promise<ReadonlySet<string>> {
  const registry = await loadSlugRegistry(ctx.bucket, 'offices');
  const prefix = `contest:${state}|`;
  const keys = new Set<string>();
  for (const identity of registry.keys()) {
    if (identity.startsWith(prefix)) {
      keys.add(identity.slice('contest:'.length));
    }
  }
  return keys;
}

export const DEFAULT_S03_CONTESTS_DEPS: S03ContestsDeps = Object.freeze({
  loadRules: () => loadLocalContestRules(),
  loadMedslYear,
  resultsSources: (state: string) => STATE_RESULTS_SOURCES[state as StateCode] ?? [],
  loadUnits: stageOneUnits,
  hasTemplate: async (ctx: RunContext, state: string) =>
    (await readTemplateOutput(ctx, state)) !== null,
  loadExistingKeys: existingInventoryKeys,
});

type GroupDraft = {
  group: Omit<ContestGroup, 'magnitude' | 'rows'>;
  magnitudes: Set<number>;
  rows: number;
};

function finish(draft: GroupDraft): ContestGroup {
  const [only] = draft.magnitudes;
  return {
    ...draft.group,
    // One "vote for" count across the contest's rows, else not known.
    magnitude: draft.magnitudes.size === 1 && only !== undefined ? only : null,
    rows: draft.rows,
  };
}

/**
 * One year's LOCAL rows grouped by year, date, stage, special, office, district and place
 * (PIPE-contest-inventory step 1). A row whose stage gives no election kind is counted, not grouped.
 */
async function medslGroups(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  state: string,
  counts: Record<ContestsCount, number>,
): Promise<readonly ContestGroup[]> {
  const drafts = new Map<string, GroupDraft>();
  const unknownKinds = new Set<string>();
  for await (const row of readMedslLocalRows(source.lines(), state)) {
    if ('skip' in row) continue;
    const key = [
      String(row.year),
      row.date,
      row.stage,
      String(row.special),
      row.office,
      row.district,
      row.jurisdictionFips ?? '',
    ].join('\u0000');
    let draft = drafts.get(key);
    if (draft === undefined) {
      const kind = medslKind(row.stage, row.special);
      if (kind === null) {
        unknownKinds.add(key);
        continue;
      }
      draft = {
        group: {
          source: 'medsl',
          electionDate: row.date,
          kind,
          special: row.special,
          officeText: row.office,
          districtText: collapse(row.district),
          jurisdictionText: row.jurisdictionName,
          countyFips: row.countyFips,
          sourceUrl: source.sourceUrl,
        },
        magnitudes: new Set(),
        rows: 0,
      };
      drafts.set(key, draft);
    }
    draft.rows += 1;
    if (row.magnitude !== null) {
      draft.magnitudes.add(row.magnitude);
    }
  }
  counts.kind_unknown += unknownKinds.size;
  return [...drafts.values()].map(finish);
}

/** A parse context with no stage outputs: a contest's kind is what its source says. */
function sourceOnlyParse(ctx: RunContext, state: string): ParseContext {
  return {
    state,
    today: ctx.today,
    checkedAt: ctx.now.toISOString(),
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

/** One stored export's tallies grouped by contest, place and district (step 1). */
function exportGroups(
  ctx: RunContext,
  state: string,
  source: StateResultsSource,
  stored: StoredExport,
  tallies: readonly ContestTally[],
  counts: Record<ContestsCount, number>,
  units: readonly UnitIndexEntry[],
): readonly ContestGroup[] {
  // On the reviewed CEDA reports, full terms on the Secretary's exact November
  // general dates establish inventory only. Check the stored receipt even on a cache hit.
  const ceda = source.id === 'ca-ceda-city-results' || source.id === 'ca-ceda-school-results';
  if (
    ceda &&
    (state !== 'CA' ||
      source.state !== 'CA' ||
      !source.inventoryOnly ||
      !reviewedCedaReport(source.id, stored) ||
      stored.date >= ctx.today ||
      tallies.some(
        (t) =>
          t.partyText !== null ||
          t.electionLabel !== null ||
          t.magnitude !== null ||
          t.candidates.length !== 0 ||
          t.writeInTotal !== 0,
      ))
  ) {
    counts.export_unreadable += 1;
    return [];
  }
  const parse = sourceOnlyParse(ctx, state);
  const drafts = new Map<string, GroupDraft>();
  const unknownKinds = new Set<string>();
  for (const tally of tallies) {
    const key = [tally.contestName, tally.jurisdictionText ?? '', tally.districtText ?? ''].join(
      '\u0000',
    );
    let draft = drafts.get(key);
    if (draft === undefined) {
      if (unknownKinds.has(key)) continue;
      const kind = ceda
        ? 'general'
        : kindFromSource(source.state, tally, stored.date, parse, source.id);
      if (kind === null) {
        unknownKinds.add(key);
        continue;
      }
      const countyScoped = isCountyScopedSource(source);
      draft = {
        group: {
          source: source.id,
          electionDate: stored.date,
          kind,
          special: kind === 'special',
          officeText: tally.contestName,
          districtText: collapse(tally.districtText),
          jurisdictionText: collapse(tally.jurisdictionText),
          // A county site's contests are its county's: its county code tells same-named units apart
          // and prevents matching a namesake district wholly in another county.
          countyFips:
            source.severalPerDate === true || countyScoped
              ? siteCountyFips(tally.jurisdictionText, units)
              : null,
          ...(countyScoped ? { countyScoped: true } : {}),
          sourceUrl: stored.url,
        },
        magnitudes: new Set(),
        rows: 0,
      };
      drafts.set(key, draft);
    }
    draft.rows += 1;
    if (tally.magnitude !== null) {
      draft.magnitudes.add(tally.magnitude);
    }
  }
  counts.kind_unknown += unknownKinds.size;
  return [...drafts.values()].map(finish);
}

function unplacedRow(item: Unplaced): UnplacedRow {
  const { group } = item;
  return {
    source: group.source,
    year: Number(group.electionDate.slice(0, 4)),
    office_text: group.officeText,
    district_text: group.districtText,
    jurisdiction_text: group.jurisdictionText,
    reason: item.reason,
    rows: Math.max(1, group.rows),
  };
}

function unplacedOrder(a: UnplacedRow, b: UnplacedRow): number {
  return (
    byteOrder(a.source, b.source) ||
    a.year - b.year ||
    byteOrder(a.office_text, b.office_text) ||
    byteOrder(a.district_text ?? '', b.district_text ?? '') ||
    byteOrder(a.jurisdiction_text ?? '', b.jurisdiction_text ?? '') ||
    byteOrder(a.reason, b.reason)
  );
}

function zeroCounts(): Record<ContestsCount, number> {
  return Object.fromEntries(CONTESTS_COUNTS.map((name) => [name, 0])) as Record<
    ContestsCount,
    number
  >;
}

/** The non-blocking `contests` check: every count as `name=count` and the MEDSL years read. */
export function contestsCheck(
  counts: Readonly<Record<ContestsCount, number>>,
  yearsRead: readonly number[] = [],
): {
  name: string;
  passed: boolean;
  detail: string;
} {
  const base = CONTESTS_COUNTS.map((name) => `${name}=${String(counts[name])}`).join(' ');
  const years = yearsRead.length === 0 ? 'none' : yearsRead.join(',');
  return {
    name: CONTESTS_CHECK,
    passed: true,
    detail: `${base} years_read=${years}`,
  };
}

/** The MEDSL years recorded as read in a previous stage metadata record. */
export function previousYearsRead(meta: StageMeta | null): readonly MedslYear[] {
  const detail = meta?.checks.find((check) => check.name === CONTESTS_CHECK)?.detail ?? '';
  const token = detail.split(' ').find((part) => part.startsWith('years_read='));
  if (token === undefined) return [];
  const raw = token.slice('years_read='.length);
  if (raw === '' || raw === 'none') return [];
  return raw
    .split(',')
    .map((part) => Number(part))
    .filter((year): year is MedslYear => MEDSL_YEAR_SET.has(year));
}

/** The placed-contest count recorded in a previous stage metadata record, or null when absent. */
export function previousPlacedCount(meta: StageMeta | null): number | null {
  const detail = meta?.checks.find((check) => check.name === CONTESTS_CHECK)?.detail ?? '';
  const token = detail.split(' ').find((part) => part.startsWith('placed='));
  if (token === undefined) return null;
  const parsed = Number(token.slice('placed='.length));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * The blocking `inventory_shrink` check: fails when placed contests drop by more than 10% and
 * more than 10 contests compared to the previous run. Passes when there is no previous output,
 * and allows intentional row-merging drops when placed contests hold steady.
 */
export function inventoryShrinkCheck(
  currentPlaced: number,
  previousPlaced: number | null,
  rows?: { readonly current: number; readonly previous: number | null },
): { name: string; passed: boolean; detail: string } {
  const rowSuffix =
    rows === undefined
      ? ''
      : ` rows=${String(rows.current)} previous_rows=${rows.previous === null ? 'none' : String(rows.previous)}`;
  if (previousPlaced === null) {
    return {
      name: INVENTORY_SHRINK,
      passed: true,
      detail: `placed=${String(currentPlaced)} previous=none${rowSuffix}`,
    };
  }
  const drop = previousPlaced - currentPlaced;
  const shrunk =
    drop > INVENTORY_SHRINK_MIN_ROWS && drop * 100 > previousPlaced * INVENTORY_SHRINK_MAX_PCT;
  return {
    name: INVENTORY_SHRINK,
    passed: !shrunk,
    detail: `placed=${String(currentPlaced)} previous=${String(previousPlaced)} drop=${String(Math.max(0, drop))}${rowSuffix}`,
  };
}

/**
 * One non-blocking `contests:<YYYY>` check per year with groups: `groups=<n> placed=<n>
 * unplaced=<n>`, the unplaced counted by every reason.
 */
export function contestsYearChecks(
  groups: readonly Pick<ContestGroup, 'electionDate'>[],
  unplaced: readonly { readonly group: Pick<ContestGroup, 'electionDate'> }[],
): { name: string; passed: boolean; detail: string }[] {
  const years = new Map<string, { groups: number; unplaced: number }>();
  for (const group of groups) {
    const year = group.electionDate.slice(0, 4);
    const known = years.get(year) ?? { groups: 0, unplaced: 0 };
    known.groups += 1;
    years.set(year, known);
  }
  for (const item of unplaced) {
    const known = years.get(item.group.electionDate.slice(0, 4));
    if (known !== undefined) known.unplaced += 1;
  }
  return [...years]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([year, counts]) => ({
      name: `${CONTESTS_CHECK}:${year}`,
      passed: true,
      detail: `groups=${String(counts.groups)} placed=${String(counts.groups - counts.unplaced)} unplaced=${String(counts.unplaced)}`,
    }));
}

/** The `inventory_valid` gate: every row parses and keys are unique. */
function inventoryValid(rows: readonly unknown[]): {
  name: string;
  passed: boolean;
  detail: string;
} {
  let invalid = 0;
  const keys = new Set<string>();
  let duplicate = 0;
  for (const row of rows) {
    const parsed = InventoryRowSchema.safeParse(row);
    if (!parsed.success) {
      invalid += 1;
      continue;
    }
    if (keys.has(parsed.data.key)) {
      duplicate += 1;
    }
    keys.add(parsed.data.key);
  }
  return {
    name: INVENTORY_VALID,
    passed: invalid === 0 && duplicate === 0,
    detail: `rows=${String(rows.length)} invalid=${String(invalid)} duplicate=${String(duplicate)}`,
  };
}

/** Stage 3b with `deps` in place of the default rules, MEDSL loader, sources and stage 1 reads. */
export function makeS03Contests(overrides: Partial<S03ContestsDeps> = {}): HistoryStageModule {
  const deps: S03ContestsDeps = { ...DEFAULT_S03_CONTESTS_DEPS, ...overrides };
  return {
    id: 's03-contests',
    milestone: 2,
    blockingChecks: [...S03_CONTESTS_BLOCKING_CHECKS],
    async states(ctx) {
      return (await listStageStates(ctx, 's01-base')).filter((state) => state !== 'US');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const loadExistingKeys = deps.loadExistingKeys ?? existingInventoryKeys;
      const [rules, units, template, previousMeta, existingKeys] = await Promise.all([
        deps.loadRules(),
        deps.loadUnits(ctx, state),
        deps.hasTemplate(ctx, state),
        readStageMeta(ctx.bucket, 's03-contests', state),
        loadExistingKeys(ctx, state),
      ]);
      const counts = zeroCounts();
      const groups: ContestGroup[] = [];
      const yearStatus = new Map<MedslYear, 'ok' | 'failed' | 'needs_seed' | 'not_found'>();
      const yearsRead: MedslYear[] = [];

      for (const year of MEDSL_YEARS) {
        const source = await deps.loadMedslYear(ctx, year, state);
        if (source.status !== 'ok') {
          yearStatus.set(year, source.status);
          // A guestbook year is `needs_seed` until the owner seeds it (OI-medsl-guestbook).
          ctx.log.info('contests.medsl_year', { state, year, status: source.status });
          continue;
        }
        try {
          appendAll(groups, await medslGroups(source, state, counts));
          counts.medsl_years += 1;
          yearStatus.set(year, 'ok');
          yearsRead.push(year);
        } catch (error) {
          if (error instanceof MedslFormatError) {
            ctx.log.warn('contests.medsl_year', {
              state,
              year,
              status: 'failed',
              line: error.line,
            });
            yearStatus.set(year, 'failed');
            counts.medsl_year_failed += 1;
            continue;
          }
          // A file without a column the LOCAL reader needs (Wisconsin's 2018 file, in an older
          // layout) gives that year no group, as in stage 7; the other years still count.
          if (error instanceof MedslHeaderError) {
            ctx.log.warn('contests.medsl_year', {
              state,
              year,
              status: 'header',
              missing: error.missing.join(','),
            });
            yearStatus.set(year, 'failed');
            counts.medsl_year_failed += 1;
            continue;
          }
          throw error;
        }
      }

      const lost = previousYearsRead(previousMeta).filter(
        (year) => yearStatus.get(year) === 'failed',
      );
      if (lost.length > 0) {
        ctx.log.warn('contests.year_unreadable', { state, lost });
        return { files: [], checks: [], datasets: {}, skipped: true };
      }

      for (const source of deps.resultsSources(state)) {
        for (const stored of await listReadableExports(ctx, source)) {
          let tallies: readonly ContestTally[];
          try {
            tallies = await readTallies(ctx, source, stored);
          } catch (error) {
            if (error instanceof ResultsFormatError) {
              counts.export_unreadable += 1;
              continue;
            }
            throw error;
          }
          counts.exports += 1;
          appendAll(groups, exportGroups(ctx, state, source, stored, tallies, counts, units));
        }
      }

      const { rows, unplaced } = buildInventory(groups, rules, units, state, {
        existingKeys,
        ...(state === 'NM'
          ? { fallbackPlace: (group, index) => placeNmContestForInventory(group, index) }
          : {}),
      });
      counts.groups = groups.length;
      counts.placed = groups.length - unplaced.length;
      for (const item of unplaced) {
        counts[item.reason] += 1;
      }
      // A state with no template still gets its rows; stage 4 applies them once a template lands.
      counts.no_template = template ? 0 : groups.length;
      counts.rows = rows.length;
      counts.special_only = rows.filter((row) => row.special_only).length;

      const unplacedRows = unplaced.map(unplacedRow).sort(unplacedOrder);
      const files = [
        await opts.out.writeRows(S03_CONTESTS_FILES.inventory, rows),
        await opts.out.writeRows(S03_CONTESTS_FILES.unplaced, unplacedRows),
      ];
      const previousPlaced = previousPlacedCount(previousMeta);
      const previousRows =
        previousMeta?.files.find((file) => file.name === S03_CONTESTS_FILES.inventory)?.rows ??
        null;
      const shrink =
        previousPlaced !== null
          ? inventoryShrinkCheck(counts.placed, previousPlaced, {
              current: rows.length,
              previous: previousRows,
            })
          : inventoryShrinkCheck(rows.length, previousRows);
      if (shrink.passed && previousRows !== null && rows.length < previousRows) {
        ctx.log.warn('contests.inventory_rows_dropped', {
          state,
          rows: rows.length,
          previous_rows: previousRows,
          row_drop: previousRows - rows.length,
          placed: counts.placed,
          previous_placed: previousPlaced,
        });
      }
      const check = contestsCheck(counts, yearsRead);
      const yearChecks = contestsYearChecks(groups, unplaced);
      ctx.log.info('contests.counts', { state, ...counts });
      for (const year of yearChecks) {
        ctx.log.info('contests.year', { state, year: year.name.slice(-4), counts: year.detail });
      }
      return { files, checks: [inventoryValid(rows), shrink, check, ...yearChecks], datasets: {} };
    },
    // The results stage asks for the archived elections from the year on; the inventory then
    // reads them with everything else stored.
    withFrom(): StageModule {
      return makeS03Contests(overrides);
    },
  };
}

/** Stage 3b with the repository's rules, MEDSL loader and results sources. */
export const s03Contests: StageModule = makeS03Contests();
