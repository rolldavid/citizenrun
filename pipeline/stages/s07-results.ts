// Stage 7, results (PIPE-results-money): MEDSL precinct returns of the 2018 to
// 2024 general elections as B-results rows for federal, statewide and legislative offices. Stage 7
// owns `results` and writes no facts. The district overlap runs in a scratch PostGIS database.
import { join } from 'node:path';
import {
  BDistrictSchema,
  BGeometrySchema,
  BOfficeSchema,
  RefIdSchema,
  text,
} from '@citizenrun/shared';
import type { BDistrict, BResult, ElectionKind, TurnoutClass } from '@citizenrun/shared';
import { classifyTurnout } from '@citizenrun/rules';
import { z } from 'zod';
import { loadMedslOfficeMap, loadParties } from '../lib/data-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { scratchServerUrl, withScratchDb } from '../lib/scratch-db.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { readTemplateOutput } from '../templates/output.ts';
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
  buildContestResult,
  candidatesCut,
  dropDuplicateContests,
  dropSpecialsWonByRegularWinner,
  medslKind,
  resultKey,
} from './s07-results-aggregate.ts';
import type { BuiltContest } from './s07-results-aggregate.ts';
import {
  concurrentTopOffice,
  contestKind,
  emptyDateOffices,
  noteDateOffice,
  positionOfSlug,
  resolveOffice,
  retentionOffices,
  retentionRuleOf,
  senateClassOfSlug,
} from './s07-results-map.ts';
import type {
  DateOffices,
  MapContext,
  MapOffice,
  RetentionOffice,
  Unmapped,
} from './s07-results-map.ts';
import { computeOverlap } from './s07-results-overlap.ts';
import type { CurrentShape, PastShape } from './s07-results-overlap.ts';
import { loadStateElections } from './shared/elections-io.ts';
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

/** A precinct name that names a sum of precincts: `District 1 Totals`, `COUNTY TOTALS`, `TOTAL`. */
const AGGREGATE_PRECINCT = /\btotals?\b/i;
/**
 * How far a precinct's count may stand from the sum of the precincts named after it and still be
 * their subtotal: two votes, or one in a hundred of its own count when that is more.
 */
const SUBTOTAL_SLACK_VOTES = 2;
const SUBTOTAL_SLACK_SHARE = 100;
/**
 * The fewest votes a subtotal holds over its county's contests: a few votes in a small precinct
 * match the precincts named after it by chance.
 */
const SUBTOTAL_MIN_VOTES = 100;

/** The contest fields a precinct's rows share with every other precinct of the contest. */
function contestOf(item: MedslRow): string {
  return [
    item.dataverse,
    item.office,
    item.district,
    item.stage,
    String(item.special),
    item.date,
  ].join('|');
}

/** A precinct's row of one candidate in one contest, whatever its mode; null without a precinct. */
function precinctRowKey(item: MedslRow): string | null {
  if (item.precinctKey === null) {
    return null;
  }
  return `${item.precinctKey}|${contestOf(item)}|${item.candidate}`;
}

/** The end of the county and jurisdiction part of a key (the second `|`). */
function placeEnd(key: string): number {
  return key.indexOf('|', key.indexOf('|') + 1);
}

/** Why a row of the read dataverses is left out of the sums, or `count`. */
export type PrecinctVerdict =
  'count' | 'mode_breakdown' | 'aggregate_precinct' | 'subtotal_precinct';

export type PrecinctScan = {
  /** How many precinct rows hold a TOTAL that differs from the sum of their other modes. */
  readonly differs: number;
  /** What the second pass does with a row of the read dataverses. */
  verdict(item: MedslRow): PrecinctVerdict;
};

/** One candidate's votes in one precinct: the TOTAL rows and the rows of every other mode. */
type ModeSums = { total: number | null; other: number | null };

/** The votes a precinct's candidate is counted with: the TOTAL where there is one. */
function countedVotes(sums: ModeSums | undefined): number {
  return sums === undefined ? 0 : (sums.total ?? sums.other ?? 0);
}

/** How a precinct compared with the precincts named after it in one contest. */
type SubtotalMatch = { matched: boolean; votes: number };

/**
 * The precincts of one contest in one county and jurisdiction whose name followed by a space
 * starts other precinct names (`Allendale` beside `Allendale 1` and `Allendale Provisional`), each
 * with whether its count for every candidate is the sum of theirs within the slack. A precinct
 * with no votes says nothing and is left out. Names are judged longest first, so a subtotal inside
 * another (`Englewood Cliffs` inside `Englewood`) is taken out with its precincts before the outer
 * one is summed.
 */
function subtotalMatches(
  precincts: ReadonlyMap<string, ReadonlyMap<string, ModeSums>>,
): ReadonlyMap<string, SubtotalMatch> {
  const names = [...precincts.keys()]
    .filter((name) => !AGGREGATE_PRECINCT.test(name))
    .sort(byteOrder);
  const matches = new Map<string, SubtotalMatch>();
  const subtotals = new Set<string>();
  const longestFirst = names
    .map((name, index) => ({ name, index }))
    .sort((a, b) => b.name.length - a.name.length);
  for (const { name, index } of longestFirst) {
    const parts: string[] = [];
    // Every name that starts with this one sorts right after it.
    for (let next = index + 1; next < names.length; next += 1) {
      const other = names[next] ?? '';
      if (!other.startsWith(name)) {
        break;
      }
      if (other.startsWith(`${name} `)) {
        parts.push(other);
      }
    }
    const inner = parts.filter((part) => subtotals.has(part));
    const summed = parts.filter(
      (part) => !subtotals.has(part) && !inner.some((sub) => part.startsWith(`${sub} `)),
    );
    if (summed.length === 0) {
      continue;
    }
    const own = precincts.get(name);
    const candidates = new Set(own?.keys());
    for (const part of summed) {
      for (const candidate of precincts.get(part)?.keys() ?? []) {
        candidates.add(candidate);
      }
    }
    let ownVotes = 0;
    let within = true;
    for (const candidate of candidates) {
      const votes = countedVotes(own?.get(candidate));
      const sum = summed.reduce(
        (acc, part) => acc + countedVotes(precincts.get(part)?.get(candidate)),
        0,
      );
      ownVotes += votes;
      if (
        Math.abs(votes - sum) >
        Math.max(SUBTOTAL_SLACK_VOTES, Math.floor(votes / SUBTOTAL_SLACK_SHARE))
      ) {
        within = false;
      }
    }
    if (within && ownVotes === 0) {
      continue;
    }
    matches.set(name, { matched: within, votes: ownVotes });
    if (within) {
      subtotals.add(name);
    }
  }
  return matches;
}

/**
 * The subtotal precincts of one county and jurisdiction: a precinct is one when it is its parts'
 * sum in every contest where it has parts and holds at least SUBTOTAL_MIN_VOTES votes over them. A
 * precinct that only shares the start of its name with others (`Wilton` beside `Wilton City`) has
 * its own votes, and matches in no more than a contest or two by chance, so it is kept.
 */
function placeSubtotals(
  contests: ReadonlyMap<string, ReadonlyMap<string, ReadonlyMap<string, ModeSums>>>,
): ReadonlySet<string> {
  const judged = new Map<string, { matched: boolean; votes: number }>();
  for (const precincts of contests.values()) {
    for (const [name, match] of subtotalMatches(precincts)) {
      const seen = judged.get(name) ?? { matched: true, votes: 0 };
      seen.matched &&= match.matched;
      seen.votes += match.votes;
      judged.set(name, seen);
    }
  }
  const out = new Set<string>();
  for (const [name, seen] of judged) {
    if (seen.matched && seen.votes >= SUBTOTAL_MIN_VOTES) {
      out.add(name);
    }
  }
  return out;
}

/**
 * First pass over a year's file: the rows that are not counted, because PIPE-results-money step 4
 * sums votes over precincts and a sum of precincts is not one.
 * - Some files write a precinct's votes once per mode and again as a TOTAL row; where a TOTAL row
 *   exists it is the one counted (`mode_breakdown`).
 * - Some write the sum of a county, a district or a jurisdiction as a precinct named for it
 *   (`Camden Totals`, `District 1 Totals`, `TOTAL`); such a row is left out when the same county,
 *   contest and candidate also has precinct rows (`aggregate_precinct`). A county that reports
 *   only its total keeps it.
 * - Some write a municipality's sum under its bare name beside its precincts (`Allendale` beside
 *   `Allendale 1`); such a row is left out when its counts are its precincts' sums
 *   (`subtotal_precinct`).
 */
export async function scanPrecincts(
  lines: AsyncIterable<string>,
  state: string,
): Promise<PrecinctScan> {
  // County and jurisdiction, then the contest, then the precinct, then the candidate.
  const places = new Map<string, Map<string, Map<string, Map<string, ModeSums>>>>();
  for await (const item of readMedslRows(lines, state)) {
    if ('skip' in item || !READ_DATAVERSES.has(item.dataverse) || item.precinctKey === null) {
      continue;
    }
    const end = placeEnd(item.precinctKey);
    const place = item.precinctKey.slice(0, end);
    const name = item.precinctKey.slice(end + 1);
    const contests = places.get(place) ?? new Map<string, Map<string, Map<string, ModeSums>>>();
    places.set(place, contests);
    const contest = contestOf(item);
    const precincts = contests.get(contest) ?? new Map<string, Map<string, ModeSums>>();
    contests.set(contest, precincts);
    const candidates = precincts.get(name) ?? new Map<string, ModeSums>();
    precincts.set(name, candidates);
    const sums = candidates.get(item.candidate) ?? { total: null, other: null };
    candidates.set(item.candidate, sums);
    if (item.mode === 'TOTAL') {
      sums.total = (sums.total ?? 0) + item.votes;
    } else {
      sums.other = (sums.other ?? 0) + item.votes;
    }
  }
  const totals = new Set<string>();
  const dropped = new Map<string, 'aggregate_precinct' | 'subtotal_precinct'>();
  let differs = 0;
  for (const [place, contests] of places) {
    const subtotals = placeSubtotals(contests);
    for (const [contest, precincts] of contests) {
      const keyOf = (name: string, candidate: string): string =>
        `${place}|${name}|${contest}|${candidate}`;
      const withPrecincts = new Set<string>();
      for (const [name, candidates] of precincts) {
        if (!AGGREGATE_PRECINCT.test(name)) {
          for (const candidate of candidates.keys()) {
            withPrecincts.add(candidate);
          }
        }
      }
      for (const [name, candidates] of precincts) {
        const aggregate = AGGREGATE_PRECINCT.test(name);
        for (const [candidate, sums] of candidates) {
          if (sums.total !== null && sums.other !== null) {
            totals.add(keyOf(name, candidate));
            if (sums.total !== sums.other) {
              differs += 1;
            }
          }
          if (aggregate && withPrecincts.has(candidate)) {
            dropped.set(keyOf(name, candidate), 'aggregate_precinct');
          }
        }
      }
      if (subtotals.size === 0) {
        continue;
      }
      for (const [name, match] of subtotalMatches(precincts)) {
        if (match.matched && subtotals.has(name)) {
          for (const candidate of precincts.get(name)?.keys() ?? []) {
            dropped.set(keyOf(name, candidate), 'subtotal_precinct');
          }
        }
      }
    }
  }
  return {
    differs,
    verdict(item) {
      const key = precinctRowKey(item);
      if (key === null) {
        return 'count';
      }
      return (
        dropped.get(key) ?? (item.mode !== 'TOTAL' && totals.has(key) ? 'mode_breakdown' : 'count')
      );
    },
  };
}

/** Streams one year's file into contests, unmapped groups and counts. */
async function readYear(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  x: {
    state: string;
    map: MapContext;
    levels: ReadonlyMap<string, string>;
    parties: PartiesFile;
    retention: ReadonlyMap<string, RetentionOffice>;
  },
): Promise<YearRead> {
  const read: YearRead = {
    contests: new Map(),
    unmapped: new Map(),
    counts: new Map(),
    dates: new Map(),
    rows: 0,
  };
  const scan = await scanPrecincts(source.lines(), x.state);
  if (scan.differs > 0) {
    bump(read.counts, 'mode_total_differs', scan.differs);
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
    const verdict = scan.verdict(item);
    if (verdict !== 'count') {
      bump(read.counts, `rows_skipped:${verdict}`);
      continue;
    }
    const medsl = medslKind(item.stage, item.special);
    if (medsl === null) {
      bump(read.counts, `rows_skipped:stage:${item.stage}`);
      continue;
    }
    const resolved = resolveOffice(item, x.map);
    if ('unmapped' in resolved) {
      addUnmapped(read.unmapped, item, resolved.unmapped, 1);
      continue;
    }
    // O-E: a contest on the date of its office's retention election is that retention election.
    const kind = contestKind(medsl, resolved.slug, item.date, x.retention);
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

/** Each office's district's voting-age population, where stage 1 knows it. */
export function adultsByOffice(
  refs: readonly Pick<OfficeRefRow, 'slug' | 'district_key'>[],
  districts: readonly Pick<BDistrict, 'source_key' | 'population_18'>[],
): ReadonlyMap<string, number> {
  const byDistrict = new Map<string, number>();
  for (const row of districts) {
    if (row.population_18 !== null) {
      byDistrict.set(row.source_key, row.population_18);
    }
  }
  const out = new Map<string, number>();
  for (const ref of refs) {
    const adults = byDistrict.get(ref.district_key);
    if (adults !== undefined && !out.has(ref.slug)) {
      out.set(ref.slug, adults);
    }
  }
  return out;
}

/** True when a contest counts more votes than its district has people of voting age. */
export function overAdults(
  row: Pick<BResult, 'office_key' | 'total_votes'>,
  adults: ReadonlyMap<string, number>,
): boolean {
  const limit = adults.get(row.office_key);
  return limit !== undefined && row.total_votes !== null && row.total_votes > limit;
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
  const elections = await loadStateElections(ctx, state);
  const electionKeys: ReadonlySet<string> = new Set(elections.map((row) => row.source_key));
  const retention = retentionOffices({
    elections,
    refs,
    template: (await readTemplateOutput(ctx, state))?.template ?? null,
  });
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
        const read = await readYear(source, { state, map, levels, parties, retention });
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
  const adults = adultsByOffice(refs, districts ?? []);
  const built: BuiltContest[] = [];
  const checkedAt = ctx.now.toISOString();
  for (const acc of contests) {
    const turnout = turnoutClass(acc.tally, state, dates);
    if (turnout === null) {
      bump(counts, 'skipped:date');
      continue;
    }
    const input = acc.tally.input();
    const result = buildContestResult(input, retentionRuleOf(input.slug, retention), {
      turnoutClass: turnout,
      sourceUrl: acc.sourceUrl,
      checkedAt,
      electionKeys,
    });
    if ('skip' in result) {
      bump(counts, `skipped:${result.skip}`);
      continue;
    }
    if (overAdults(result.row, adults)) {
      // More votes than the district has adults: the file counted something twice.
      bump(counts, 'skipped:votes_over_population');
      ctx.log.warn('s07_results.votes_over_population', {
        state,
        office: result.row.office_key,
        date: result.row.election_date,
      });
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
