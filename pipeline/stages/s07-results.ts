// Stage 7, results (PIPE-results-money): MEDSL precinct returns of the 2018 to
// 2024 general elections as B-results rows for federal, statewide and legislative offices. Stage 7
// owns `results` and writes no facts. The district overlap runs in a scratch PostGIS database.
import { join } from 'node:path';
import {
  BDistrictSchema,
  BElectionSchema,
  BGeometrySchema,
  BOfficeSchema,
  RefIdSchema,
  text,
} from '@citizenrun/shared';
import type { ElectionKind, TurnoutClass } from '@citizenrun/shared';
import { classifyTurnout } from '@citizenrun/rules';
import { z } from 'zod';
import { loadMedslOfficeMap, loadParties } from '../lib/data-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { scratchServerUrl, withScratchDb } from '../lib/scratch-db.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { datasetEntry } from '../sources/dataset.ts';
import {
  MEDSL_READ_DATAVERSES,
  MEDSL_YEARS,
  MedslFormatError,
  MedslHeaderError,
  loadMedslYear,
  readMedslRows,
} from '../sources/medsl.ts';
import type { MedslRow, MedslYear, MedslYearSource } from '../sources/medsl.ts';
import { loadPastLayer, pastDataset } from '../sources/tiger-past.ts';
import type { PastLayer } from '../sources/tiger-past.ts';
import {
  ContestTally,
  buildResult,
  candidatesCut,
  dropDuplicateContests,
  dropSpecialsWonByRegularWinner,
  medslKind,
  resultKey,
} from './s07-results-aggregate.ts';
import type { BuiltContest } from './s07-results-aggregate.ts';
import {
  concurrentTopOffice,
  emptyDateOffices,
  noteDateOffice,
  positionOfSlug,
  resolveOffice,
  senateClassOfSlug,
} from './s07-results-map.ts';
import type { DateOffices, MapContext, MapOffice, Unmapped } from './s07-results-map.ts';
import { computeOverlap } from './s07-results-overlap.ts';
import type { CurrentShape, PastShape } from './s07-results-overlap.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S07_RESULTS_FILES = Object.freeze({
  results: 'results',
  unmapped: 'unmapped',
  coverage: 'coverage',
});

/** The blocking check: at least one MEDSL year was read for the state. */
export const MEDSL_YEARS_CHECK = 'medsl_years';

export type S07ResultsDeps = { readonly withScratchDb: typeof withScratchDb };

export const UnmappedRowSchema = z.strictObject({
  source_key: z.string().min(1).max(4500),
  year: z.int().min(1900).max(2100),
  dataverse: text(40),
  // A ballot question's text is its office string; MEDSL writes some at over 500 characters.
  office: text(4000),
  district: z.string().max(400),
  reason: z.enum([
    'office_string',
    'district_code',
    'district_overlap',
    'position',
    'senate_special_ambiguous',
    'statewide_ambiguous',
    'no_office',
  ]),
  rows: z.int().min(1),
});
export type UnmappedRow = z.infer<typeof UnmappedRowSchema>;

export const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

const OfficeTypeRowSchema = z.looseObject({ id: RefIdSchema, level: z.string().min(1).max(20) });
const READ_DATAVERSES: ReadonlySet<string> = new Set(MEDSL_READ_DATAVERSES);
const PAST_LAYERS: readonly PastLayer[] = ['cd', 'sldu', 'sldl'];
const CURRENT_KEY = /^tiger:(cd|sldu|sldl):/;
const STATE_KEY = /^tiger:state:(\d{2})$/;

/** A state with no complete stage 1 output to find its FIPS code and current districts in. */
export class ResultsInputMissing extends Error {
  override readonly name = 'ResultsInputMissing';

  constructor(state: string, what: string) {
    super(`the state ${state} has no complete ${what}`);
  }
}

type Accumulator = {
  tally: ContestTally;
  sourceUrl: string;
  origin: BuiltContest['origin'];
};

type YearRead = {
  contests: Map<string, Accumulator>;
  unmapped: Map<string, UnmappedRow>;
  counts: Map<string, number>;
  dates: Map<string, DateOffices>;
  rows: number;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Map<string, number>, name: string, by = 1): void {
  counts.set(name, (counts.get(name) ?? 0) + by);
}

/** A party_simplified label as a party key; OTHER and an empty value are null. */
function partyKey(label: string, parties: PartiesFile): string | null {
  const trimmed = label.trim();
  return trimmed === '' || trimmed.toUpperCase() === 'OTHER'
    ? null
    : normaliseParty(trimmed, parties);
}

function unmappedKey(
  row: Pick<UnmappedRow, 'year' | 'dataverse' | 'office' | 'district' | 'reason'>,
): string {
  return `${String(row.year)}|${row.dataverse}|${row.office}|${row.district}|${row.reason}`;
}

function addUnmapped(
  into: Map<string, UnmappedRow>,
  where: { year: number; dataverse: string; office: string; district: string },
  reason: Unmapped,
  rows: number,
): void {
  const fields = {
    year: where.year,
    dataverse: where.dataverse,
    office: where.office,
    district: where.district,
    reason,
  };
  const key = unmappedKey(fields);
  const known = into.get(key);
  if (known === undefined) {
    into.set(key, UnmappedRowSchema.parse({ source_key: key, ...fields, rows }));
  } else {
    known.rows += rows;
  }
}

/** The map context of a state from its offices and the overlap. */
function mapContext(input: {
  state: string;
  stateFips: string;
  refs: readonly OfficeRefRow[];
  titles: ReadonlyMap<string, string>;
  officeMap: ReadonlyMap<string, string>;
  overlap: ReadonlyMap<string, string>;
  pastFeatures: ReadonlyMap<string, readonly string[]>;
}): MapContext {
  const senateByClass = new Map<1 | 2 | 3, string>();
  const officesByDistrict = new Map<string, MapOffice[]>();
  const statewideByType = new Map<string, { slug: string; title: string }[]>();
  const seen = new Set<string>();
  for (const ref of input.refs) {
    if (seen.has(ref.slug)) {
      continue;
    }
    seen.add(ref.slug);
    if (ref.office_type_id === 'us-senate') {
      const senateClass = senateClassOfSlug(ref.slug);
      if (senateClass !== null) {
        senateByClass.set(senateClass, ref.slug);
      }
    }
    const inDistrict = officesByDistrict.get(ref.district_key) ?? [];
    inDistrict.push({
      slug: ref.slug,
      officeTypeId: ref.office_type_id,
      position: positionOfSlug(ref.slug),
    });
    officesByDistrict.set(ref.district_key, inDistrict);
    if (ref.jurisdiction_key === `state:${input.state}`) {
      const ofType = statewideByType.get(ref.office_type_id) ?? [];
      ofType.push({ slug: ref.slug, title: input.titles.get(ref.slug) ?? '' });
      statewideByType.set(ref.office_type_id, ofType);
    }
  }
  return {
    state: input.state,
    stateFips: input.stateFips,
    senateByClass,
    officesByDistrict,
    statewideByType,
    officeMap: input.officeMap,
    overlap: input.overlap,
    pastFeatures: input.pastFeatures,
  };
}

/** A precinct's row of one candidate in one contest, whatever its mode; null without both. */
function modeKey(item: MedslRow): string | null {
  if (item.mode === null || item.precinctKey === null) {
    return null;
  }
  return [
    item.precinctKey,
    item.dataverse,
    item.office,
    item.district,
    item.candidate,
    item.stage,
    String(item.special),
    item.date,
  ].join('|');
}

type ModeScan = {
  /** The keys that have a TOTAL row beside rows of another mode. */
  totals: ReadonlySet<string>;
  /** How many of them hold a TOTAL that differs from the sum of their other rows. */
  differs: number;
};

/**
 * First pass over a year's file. Some files write a precinct's votes once per mode and again as a
 * TOTAL row; summing over modes would count those votes twice, so where a TOTAL row exists it is
 * the one counted.
 */
async function scanModes(lines: AsyncIterable<string>, state: string): Promise<ModeScan> {
  const sums = new Map<string, { total: number | null; other: number | null }>();
  for await (const item of readMedslRows(lines, state)) {
    if ('skip' in item || !READ_DATAVERSES.has(item.dataverse)) {
      continue;
    }
    const key = modeKey(item);
    if (key === null) {
      continue;
    }
    const seen = sums.get(key) ?? { total: null, other: null };
    if (item.mode === 'TOTAL') {
      seen.total = (seen.total ?? 0) + item.votes;
    } else {
      seen.other = (seen.other ?? 0) + item.votes;
    }
    sums.set(key, seen);
  }
  const totals = new Set<string>();
  let differs = 0;
  for (const [key, seen] of sums) {
    if (seen.total !== null && seen.other !== null) {
      totals.add(key);
      if (seen.total !== seen.other) {
        differs += 1;
      }
    }
  }
  return { totals, differs };
}

/** Streams one year's file into contests, unmapped groups and counts. */
async function readYear(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  x: {
    state: string;
    map: MapContext;
    levels: ReadonlyMap<string, string>;
    parties: PartiesFile;
  },
): Promise<YearRead> {
  const read: YearRead = {
    contests: new Map(),
    unmapped: new Map(),
    counts: new Map(),
    dates: new Map(),
    rows: 0,
  };
  const modes = await scanModes(source.lines(), x.state);
  if (modes.differs > 0) {
    bump(read.counts, 'mode_total_differs', modes.differs);
  }
  for await (const item of readMedslRows(source.lines(), x.state)) {
    read.rows += 1;
    if ('skip' in item) {
      bump(read.counts, `rows_skipped:${item.skip}`);
      continue;
    }
    const seen = read.dates.get(item.date) ?? emptyDateOffices();
    noteDateOffice(seen, item, x.map.officeMap, x.levels);
    read.dates.set(item.date, seen);
    if (!READ_DATAVERSES.has(item.dataverse)) {
      continue;
    }
    if (item.mode !== 'TOTAL' && modes.totals.size > 0) {
      const key = modeKey(item);
      if (key !== null && modes.totals.has(key)) {
        bump(read.counts, 'rows_skipped:mode_breakdown');
        continue;
      }
    }
    const kind = medslKind(item.stage, item.special);
    if (kind === null) {
      bump(read.counts, `rows_skipped:stage:${item.stage}`);
      continue;
    }
    const resolved = resolveOffice(item, x.map);
    if ('unmapped' in resolved) {
      addUnmapped(read.unmapped, item, resolved.unmapped, 1);
      continue;
    }
    accumulate(read, item, kind, resolved.slug, source.sourceUrl, x.parties);
  }
  return read;
}

function accumulate(
  read: YearRead,
  item: MedslRow,
  kind: ElectionKind,
  slug: string,
  sourceUrl: string,
  parties: PartiesFile,
): void {
  const party = kind === 'primary' ? partyKey(item.partySimplified, parties) : null;
  // Two office strings mapped to one office stay two contests, so the duplicate check sees them.
  const key = `${resultKey({ slug, date: item.date, kind, party })}|${item.dataverse}|${item.office}`;
  let acc = read.contests.get(key);
  if (acc === undefined) {
    acc = {
      tally: new ContestTally(slug, item.date, kind, party),
      sourceUrl,
      origin: {
        year: item.year,
        dataverse: item.dataverse,
        office: item.office,
        district: item.district,
        rows: 0,
      },
    };
    read.contests.set(key, acc);
  }
  acc.tally.add({
    candidate: item.candidate,
    votes: item.votes,
    writein: item.writein,
    magnitude: item.magnitude,
    party: partyKey(item.partySimplified, parties),
  });
  acc.origin.rows = acc.tally.rows;
}

function turnoutClass(
  tally: ContestTally,
  state: string,
  dates: ReadonlyMap<string, DateOffices>,
): TurnoutClass | null {
  try {
    return classifyTurnout({
      date: tally.date,
      state,
      kind: tally.kind,
      party: tally.party,
      concurrentTopOffice: concurrentTopOffice(dates.get(tally.date) ?? emptyDateOffices()),
    });
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

function yearDetail(source: MedslYearSource): string {
  return source.status === 'ok' ? 'ok' : `${source.status}:${source.detail}`;
}

/** Stage 7's results step with the scratch database `deps.withScratchDb` gives. */
export function makeS07Results(deps: S07ResultsDeps): StageModule {
  return {
    id: 's07-results',
    milestone: 3,
    blockingChecks: [MEDSL_YEARS_CHECK],
    async states(ctx) {
      return (await listStageStates(ctx, 's02-known')).filter((state) => state !== 'US');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      return runState(ctx, state, opts, deps);
    },
  };
}

async function runState(
  ctx: RunContext,
  state: string,
  opts: Parameters<StageModule['run']>[2],
  deps: S07ResultsDeps,
): Promise<StageResult> {
  // 1. Inputs.
  const refs = [
    ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []),
    ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
      []),
  ];
  const titles = new Map<string, string>();
  for (const stage of ['s02-known', 's04-expand'] as const) {
    for (const office of (await loadStageRows(ctx, stage, state, 'offices', BOfficeSchema)) ?? []) {
      titles.set(office.slug, office.title);
    }
  }
  const electionKeys: ReadonlySet<string> = new Set(
    ((await loadStageRows(ctx, 's04-expand', state, 'elections', BElectionSchema)) ?? []).map(
      (row) => row.source_key,
    ),
  );
  const districts = await loadStageRows(ctx, 's01-base', state, 'districts', BDistrictSchema);
  const stateFips = (districts ?? [])
    .map((row) => STATE_KEY.exec(row.source_key)?.[1])
    .find((fips) => fips !== undefined);
  if (stateFips === undefined) {
    throw new ResultsInputMissing(state, 's01-base districts output with the state district');
  }
  const geometry = await loadStageRows(ctx, 's01-base', state, 'geometry', BGeometrySchema);
  if (geometry === null) {
    throw new ResultsInputMissing(state, 's01-base geometry output');
  }
  const current: CurrentShape[] = geometry.flatMap((row) => {
    const layer = CURRENT_KEY.exec(row.source_key)?.[1] as PastLayer | undefined;
    return layer === undefined || row.lookup_wkb === null
      ? []
      : [{ layer, key: row.source_key, wkbHex: row.lookup_wkb }];
  });
  const officeMap = new Map(
    (await loadMedslOfficeMap())
      .filter((row) => row.state === state)
      .map((row) => [row.office, row.office_type_id] as const),
  );
  const levels = new Map(
    (await readYamlFile(join(dataDir(), 'office-types.yaml'), z.array(OfficeTypeRowSchema))).map(
      (row) => [row.id, row.level] as const,
    ),
  );
  const parties = await loadParties();

  // 2. Years.
  const checks: { name: string; passed: boolean; detail: string }[] = [];
  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> =
    {};
  const sources = new Map<MedslYear, MedslYearSource>();
  for (const year of MEDSL_YEARS) {
    const source = await loadMedslYear(ctx, year, state);
    sources.set(year, source);
    if (source.status === 'ok') {
      datasets[source.datasetId] = datasetEntry(ctx, source.datasetId, source.edition);
    }
  }
  const okYears = MEDSL_YEARS.filter((year) => sources.get(year)?.status === 'ok');

  // 3. Past layers and the overlap.
  const past: PastShape[] = [];
  const pastFeatures = new Map<string, string[]>();
  for (const year of okYears) {
    for (const layer of PAST_LAYERS) {
      const loaded = await loadPastLayer(ctx, year, layer, stateFips);
      if (loaded.status !== 'ok') {
        checks.push({
          name: `tiger_past:${String(year)}:${layer}`,
          passed: false,
          detail: `${loaded.status}:${loaded.detail}`.slice(0, 2000),
        });
        continue;
      }
      const dataset = pastDataset(layer);
      datasets[`${dataset}:${String(year)}`] = datasetEntry(ctx, dataset, String(year));
      pastFeatures.set(
        `${String(year)}|${layer}`,
        loaded.features.map((feature) => feature.geoid),
      );
      for (const feature of loaded.features) {
        past.push({ year, layer, geoid: feature.geoid, wkbHex: feature.wkbHex });
      }
    }
  }
  const overlap =
    past.length === 0 || current.length === 0
      ? new Map<string, string>()
      : await deps.withScratchDb(
          'results',
          state,
          ctx.runId,
          (db) => computeOverlap(db, past, current),
          {
            server: scratchServerUrl(ctx.env),
            log: ctx.log,
          },
        );
  const map = mapContext({ state, stateFips, refs, titles, officeMap, overlap, pastFeatures });

  // 4 to 8. Rows per year, aggregated by contest.
  const counts = new Map<string, number>();
  const unmapped = new Map<string, UnmappedRow>();
  const dates = new Map<string, DateOffices>();
  const contests: Accumulator[] = [];
  const yearsRead: number[] = [];
  for (const year of MEDSL_YEARS) {
    const source = sources.get(year);
    if (source === undefined) {
      continue;
    }
    let detail = yearDetail(source);
    let passed = source.status === 'ok';
    if (source.status === 'ok') {
      try {
        const read = await readYear(source, { state, map, levels, parties });
        bump(counts, `rows_read:${String(year)}`, read.rows);
        yearsRead.push(year);
        contests.push(...read.contests.values());
        for (const [name, value] of read.counts) {
          bump(counts, name, value);
        }
        for (const row of read.unmapped.values()) {
          addUnmapped(unmapped, row, row.reason, row.rows);
        }
        for (const [date, seen] of read.dates) {
          const into = dates.get(date) ?? emptyDateOffices();
          for (const field of Object.keys(seen) as (keyof DateOffices)[]) {
            into[field] = into[field] || seen[field];
          }
          dates.set(date, into);
        }
      } catch (error) {
        if (error instanceof MedslHeaderError) {
          checks.push({
            name: `medsl_header:${String(year)}`,
            passed: false,
            detail: error.missing.join(','),
          });
          detail = `header:${error.missing.join(',')}`;
          passed = false;
        } else if (error instanceof MedslFormatError) {
          detail = `failed:malformed${error.line === null ? '' : `:${String(error.line)}`}`;
          passed = false;
        } else {
          throw error;
        }
      }
    }
    ctx.log.info('s07_results.year', { state, year, status: source.status, passed });
    checks.push({
      name: `dataset:medsl-precinct-${String(year)}`,
      passed,
      detail: detail.slice(0, 2000),
    });
  }
  checks.push({
    name: MEDSL_YEARS_CHECK,
    passed: yearsRead.length > 0,
    detail: yearsRead.length === 0 ? 'none' : yearsRead.join(','),
  });
  if (yearsRead.length === 0) {
    // The state keeps its last good output.
    return { files: [], checks, datasets };
  }

  // Building each contest's row.
  const built: BuiltContest[] = [];
  const checkedAt = ctx.now.toISOString();
  for (const acc of contests) {
    const turnout = turnoutClass(acc.tally, state, dates);
    if (turnout === null) {
      bump(counts, 'skipped:date');
      continue;
    }
    const input = acc.tally.input();
    const result = buildResult(input, {
      turnoutClass: turnout,
      sourceUrl: acc.sourceUrl,
      checkedAt,
      electionKeys,
    });
    if ('skip' in result) {
      bump(counts, `skipped:${result.skip}`);
      continue;
    }
    if (candidatesCut(input)) {
      bump(counts, 'candidates_cut');
    }
    built.push({ row: result.row, origin: acc.origin });
  }
  const senateSlugs: ReadonlySet<string> = new Set(map.senateByClass.values());
  const { kept, unmatched } = dropSpecialsWonByRegularWinner(built, senateSlugs);
  for (const contest of unmatched) {
    addUnmapped(unmapped, contest.origin, 'senate_special_ambiguous', contest.origin.rows);
  }
  const unique = dropDuplicateContests(kept);
  bump(counts, 'duplicate_contest', unique.dropped);
  const results = unique.kept
    .map(({ row }) => row)
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  const unmappedRows = [...unmapped.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  bump(counts, 'contests', contests.length);
  bump(counts, 'results', results.length);
  bump(counts, 'candidates_cut', 0);
  for (const row of unmappedRows) {
    bump(counts, `unmapped:${row.reason}`);
  }
  const coverage = [...counts.entries()]
    .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
    .sort((a, b) => byteOrder(a.name, b.name));

  // 10. Writing.
  const files = [
    await opts.out.writeRows(S07_RESULTS_FILES.results, results),
    await opts.out.writeRows(S07_RESULTS_FILES.unmapped, unmappedRows),
    await opts.out.writeRows(S07_RESULTS_FILES.coverage, coverage),
  ];
  return { files, checks, datasets };
}

/** Stage 7's results step with the scratch PostGIS database. */
export const s07Results: StageModule = makeS07Results({ withScratchDb });
