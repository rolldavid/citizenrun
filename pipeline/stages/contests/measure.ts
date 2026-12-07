// What MEDSL's `LOCAL` rows hold per state and year (D-942 O-B): counts and office strings only,
// so the contest inventory's rules are written from what the data says. No candidate name is kept.
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readMedslLocalRows } from '../../sources/medsl-local.ts';
import { MEDSL_YEARS, MedslFormatError, loadMedslYear } from '../../sources/medsl.ts';
import type { MedslYear, MedslYearSource } from '../../sources/medsl.ts';

/** The office strings kept per state, by contests. */
export const MEASURE_TOP_OFFICES = 200;
/** The district values kept per office string, by rows. */
export const MEASURE_DISTRICT_SAMPLES = 5;

export type LocalYearStatus = 'ok' | 'needs_seed' | 'not_found' | 'failed';

export type LocalCoverageYear = {
  readonly year: number;
  readonly status: LocalYearStatus;
  /** LOCAL rows read (a row a value rule skips is not counted). */
  readonly rows: number;
  /** Distinct (`year`, `date`, `stage`, `special`, `office`, `district`, `jurisdiction_fips`). */
  readonly contests: number;
  /** Distinct non-blank `jurisdiction_fips`. */
  readonly jurisdictions: number;
  /** Contests whose every row carries the same `magnitude`. */
  readonly withMagnitude: number;
  /** Contests whose `jurisdiction_fips` is a ten-digit county subdivision code, not a county. */
  readonly subdivisionContests: number;
};

export type LocalCoverageOffice = {
  readonly office: string;
  readonly contests: number;
  readonly rows: number;
  /** Distinct `district` values, the blank one included. */
  readonly districtValues: number;
  /** The most frequent district values by rows, at most MEASURE_DISTRICT_SAMPLES. */
  readonly sampleDistricts: readonly string[];
};

export type LocalCoverage = {
  readonly state: string;
  readonly years: readonly LocalCoverageYear[];
  /** The top MEASURE_TOP_OFFICES office strings by contests, every year together. */
  readonly offices: readonly LocalCoverageOffice[];
  /** Distinct office strings, every year together (`offices` keeps the top ones only). */
  readonly distinctOffices: number;
};

const Count = z.int().min(0);
const LocalCoverageSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  years: z.array(
    z.strictObject({
      year: z.int().min(2000).max(2100),
      status: z.enum(['ok', 'needs_seed', 'not_found', 'failed']),
      rows: Count,
      contests: Count,
      jurisdictions: Count,
      withMagnitude: Count,
      subdivisionContests: Count,
    }),
  ),
  offices: z
    .array(
      z.strictObject({
        office: z.string().max(1000),
        contests: Count,
        rows: Count,
        districtValues: Count,
        sampleDistricts: z.array(z.string().max(1000)).max(MEASURE_DISTRICT_SAMPLES),
      }),
    )
    .max(MEASURE_TOP_OFFICES),
  distinctOffices: Count,
}) satisfies z.ZodType<LocalCoverage>;

export type MeasureDeps = {
  readonly loadMedslYear: (
    ctx: RunContext,
    year: MedslYear,
    state: string,
  ) => Promise<MedslYearSource>;
};

const DEFAULT_DEPS: MeasureDeps = { loadMedslYear };

/** Where a state's measure is written in the pipeline's home (PIPE-bucket-layout `reports/`). */
export function measureReportKey(state: string): string {
  if (!/^[A-Z]{2}$/.test(state)) {
    throw new Error('not a state code');
  }
  return `${bucketKeys.reportsPrefix()}contests/measure/${state}.json`;
}

type ContestTally = { office: string; magnitudes: Set<number | null>; subdivision: boolean };
type OfficeTally = { contests: number; rows: number; districts: Map<string, number> };

type YearTally = {
  rows: number;
  contests: Map<string, ContestTally>;
  jurisdictions: Set<string>;
  /** Rows per office and district, this year only. */
  officeRows: Map<string, Map<string, number>>;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Reads one year's LOCAL rows into a tally; MedslHeaderError and MedslFormatError propagate. */
async function tallyYear(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  state: string,
): Promise<YearTally> {
  const tally: YearTally = {
    rows: 0,
    contests: new Map(),
    jurisdictions: new Set(),
    officeRows: new Map(),
  };
  for await (const row of readMedslLocalRows(source.lines(), state)) {
    if ('skip' in row) {
      continue;
    }
    tally.rows += 1;
    const place = row.jurisdictionFips ?? '';
    if (place !== '') {
      tally.jurisdictions.add(place);
    }
    const key = [
      String(row.year),
      row.date,
      row.stage,
      String(row.special),
      row.office,
      row.district,
      place,
    ].join('\u0000');
    let contest = tally.contests.get(key);
    if (contest === undefined) {
      contest = { office: row.office, magnitudes: new Set(), subdivision: place.length === 10 };
      tally.contests.set(key, contest);
    }
    contest.magnitudes.add(row.magnitude);
    let districts = tally.officeRows.get(row.office);
    if (districts === undefined) {
      districts = new Map();
      tally.officeRows.set(row.office, districts);
    }
    districts.set(row.district, (districts.get(row.district) ?? 0) + 1);
  }
  return tally;
}

function emptyYear(year: number, status: LocalYearStatus): LocalCoverageYear {
  return {
    year,
    status,
    rows: 0,
    contests: 0,
    jurisdictions: 0,
    withMagnitude: 0,
    subdivisionContests: 0,
  };
}

/**
 * Counts, per year of MEDSL_YEARS, the state's LOCAL rows, contests, places and contests with a
 * magnitude, and over every year the office strings with their contests, rows and district values.
 * A year that is not `ok` (a guestbook year is `needs_seed`) counts nothing; a file that cannot be
 * parsed is `failed`. A header without a column read throws MedslHeaderError. The result is written
 * to `reports/contests/measure/<ST>.json` through `ctx.bucket`.
 */
export async function measureLocalCoverage(
  ctx: RunContext,
  state: string,
  deps: MeasureDeps = DEFAULT_DEPS,
): Promise<LocalCoverage> {
  const years: LocalCoverageYear[] = [];
  const offices = new Map<string, OfficeTally>();
  for (const year of MEDSL_YEARS) {
    const source = await deps.loadMedslYear(ctx, year, state);
    if (source.status !== 'ok') {
      ctx.log.info('contests_measure.year', { state, year, status: source.status });
      years.push(emptyYear(year, source.status));
      continue;
    }
    let tally: YearTally;
    try {
      tally = await tallyYear(source, state);
    } catch (error) {
      if (error instanceof MedslFormatError) {
        ctx.log.warn('contests_measure.year', { state, year, status: 'failed', line: error.line });
        years.push(emptyYear(year, 'failed'));
        continue;
      }
      throw error;
    }
    let withMagnitude = 0;
    let subdivisionContests = 0;
    for (const contest of tally.contests.values()) {
      const [only] = contest.magnitudes;
      if (contest.magnitudes.size === 1 && only !== null && only !== undefined) {
        withMagnitude += 1;
      }
      if (contest.subdivision) {
        subdivisionContests += 1;
      }
      const office = offices.get(contest.office) ?? { contests: 0, rows: 0, districts: new Map() };
      office.contests += 1;
      offices.set(contest.office, office);
    }
    for (const [name, districts] of tally.officeRows) {
      const office = offices.get(name);
      if (office === undefined) {
        continue;
      }
      for (const [district, rows] of districts) {
        office.rows += rows;
        office.districts.set(district, (office.districts.get(district) ?? 0) + rows);
      }
    }
    ctx.log.info('contests_measure.year', {
      state,
      year,
      status: 'ok',
      rows: tally.rows,
      contests: tally.contests.size,
    });
    years.push({
      year,
      status: 'ok',
      rows: tally.rows,
      contests: tally.contests.size,
      jurisdictions: tally.jurisdictions.size,
      withMagnitude,
      subdivisionContests,
    });
  }
  const ranked = [...offices]
    .sort(([a, x], [b, y]) => y.contests - x.contests || y.rows - x.rows || byteOrder(a, b))
    .slice(0, MEASURE_TOP_OFFICES)
    .map(([office, tally]) => ({
      office,
      contests: tally.contests,
      rows: tally.rows,
      districtValues: tally.districts.size,
      sampleDistricts: [...tally.districts]
        .sort(([a, x], [b, y]) => y - x || byteOrder(a, b))
        .slice(0, MEASURE_DISTRICT_SAMPLES)
        .map(([district]) => district),
    }));
  const result: LocalCoverage = {
    state,
    years,
    offices: ranked,
    distinctOffices: offices.size,
  };
  await ctx.bucket.putJson(measureReportKey(state), result, LocalCoverageSchema);
  return result;
}
