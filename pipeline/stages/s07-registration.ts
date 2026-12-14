// Stage 7c, registered voters (PIPE-registration, D-942 O-G): one row per district, as-of date and
// basis, from the EAC's survey (counties and county subdivisions) and from each state's own
// published statistics; where the two count one district within 7 days of each other and differ by
// more than 2%, both rows are kept and the disagreement is a conflict row (D-944). Counts only: no
// voter file is ever read (D-084).
import { BDistrictRegistrationSchema } from '@citizenrun/shared';
import type { BDistrictRegistration } from '@citizenrun/shared';
import { z } from 'zod';
import { writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { CT_CROSSWALK, loadCtCrosswalk } from '../sources/ct-cousub-crosswalk.ts';
import type { CtCrosswalk } from '../sources/ct-cousub-crosswalk.ts';
import { eavsAsOf, eavsDistrictKey, loadEavs } from '../sources/eavs.ts';
import type { EavsEditionRows, EavsUnavailable } from '../sources/eavs.ts';
import { STATE_STATISTICS_READERS } from '../sources/registration/index.ts';
import type { StateStatisticsReader, StateStatisticsRow } from '../sources/registration/index.ts';
import { REGISTRATION_LEVELS, loadStateStatistics } from '../sources/registration/schema.ts';
import type { StateStatisticsFile } from '../sources/registration/schema.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S07_REGISTRATION_FILES = Object.freeze({
  registrations: 'district_registrations',
  coverage: 'coverage',
});

/** Blocking: the state has a complete stage 1 output with its state district. */
export const BASE_DISTRICTS_CHECK = 'base_districts';
/** Blocking, per edition (`eavs_file:<dataset>`): the edition's file was read. */
export const EAVS_FILE_CHECK = 'eavs_file';
/** The state's counters as `name=count` pairs, for the coverage report. */
export const REGISTRATION_COUNTS_CHECK = 'registration';

/** Two counts of one district are compared when their dates are at most this many days apart. */
export const AGREEMENT_DAYS = 7;
/** Two compared counts disagree when they differ by more than 1/50 (2%) of the larger. */
const AGREEMENT_PARTS = 50;

const QUOTE_MAX = 500;
const DAY_MS = 86_400_000;
const NATION = 'US';
const STATE_DISTRICT = 'tiger:state:';

const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

const DistrictKeySchema = z.object({ source_key: z.string() });

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;
}

/** `'<label>: <count> registered as of <date>'`, cut to the bundle's quote length. */
export function registrationQuote(label: string, count: string, asOf: string): string {
  return `${label}: ${count} registered as of ${asOf}`.slice(0, QUOTE_MAX);
}

/**
 * The disagreements of A2 step 5 over a state's rows: every pair of an EAVS row and a state
 * statistics row of one district whose dates are at most AGREEMENT_DAYS apart is compared, and a
 * pair whose counts differ by more than 2% of the larger is one conflict row (field `registered`,
 * keyed by the district; the state's count chosen, the survey's the other). `compared` counts the
 * pairs.
 */
export function registrationConflicts(rows: readonly BDistrictRegistration[]): {
  conflicts: ConflictRow[];
  compared: number;
} {
  const byDistrict = new Map<string, BDistrictRegistration[]>();
  for (const row of rows) {
    const list = byDistrict.get(row.district_key) ?? [];
    list.push(row);
    byDistrict.set(row.district_key, list);
  }
  const conflicts: ConflictRow[] = [];
  let compared = 0;
  for (const [district, list] of [...byDistrict.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const states = list.filter((row) => row.basis === 'state_statistics');
    const surveys = list.filter((row) => row.basis === 'eavs');
    for (const state of states) {
      for (const survey of surveys) {
        if (Math.abs(dayNumber(state.as_of) - dayNumber(survey.as_of)) > AGREEMENT_DAYS) {
          continue;
        }
        compared += 1;
        const larger = Math.max(state.registered, survey.registered);
        if (AGREEMENT_PARTS * Math.abs(state.registered - survey.registered) <= larger) {
          continue;
        }
        conflicts.push({
          table: 'districts',
          row_key: district,
          field: 'registered',
          chosen: {
            value: String(state.registered),
            source_url: state.source_url,
            checked_at: state.checked_at,
          },
          others: [
            {
              value: String(survey.registered),
              source_url: survey.source_url,
              quote: survey.quote,
              checked_at: survey.checked_at,
            },
          ],
        });
      }
    }
  }
  return { conflicts, compared };
}

type Counts = Record<string, number>;

function emptyCounts(): Counts {
  const counts: Counts = {
    eavs_rows: 0,
    eavs_unmapped: 0,
    eavs_missing: 0,
    eavs_duplicate: 0,
    state_stats_duplicate: 0,
    registration_conflict: 0,
  };
  for (const level of REGISTRATION_LEVELS) {
    counts[`state_stats_rows:${level}`] = 0;
    counts[`state_stats_unmapped:${level}`] = 0;
  }
  return counts;
}

/**
 * The registration rows of one EAVS edition for a state: each row whose code maps to a district
 * stage 1 wrote and whose A1a is a count. Unmapped codes, missing counts and a second row for one
 * district are counted, never guessed.
 */
export function eavsRegistrations(input: {
  edition: EavsEditionRows;
  state: string;
  stateFips: string;
  districts: ReadonlySet<string>;
  counts: Counts;
  /** Connecticut's former-county codes to its planning-region codes (CT only). */
  crosswalk?: ReadonlyMap<string, string> | undefined;
}): BDistrictRegistration[] {
  const { edition, counts } = input;
  const asOf = eavsAsOf(edition.edition);
  const checkedAt = `${edition.dataset.confirmed_on ?? edition.dataset.downloaded_on}T00:00:00.000Z`;
  const out = new Map<string, BDistrictRegistration>();
  for (const row of edition.byState.get(input.state) ?? []) {
    const key = eavsDistrictKey(row.code, input.stateFips, input.crosswalk);
    if (key === null || !input.districts.has(key)) {
      counts['eavs_unmapped'] = (counts['eavs_unmapped'] ?? 0) + 1;
      continue;
    }
    if (row.registered === null) {
      counts['eavs_missing'] = (counts['eavs_missing'] ?? 0) + 1;
      continue;
    }
    const sourceKey = `${key}|${asOf}|eavs`;
    if (out.has(sourceKey)) {
      counts['eavs_duplicate'] = (counts['eavs_duplicate'] ?? 0) + 1;
      continue;
    }
    out.set(
      sourceKey,
      BDistrictRegistrationSchema.parse({
        source_key: sourceKey,
        district_key: key,
        as_of: asOf,
        registered: row.registered,
        // An active count above the total is not the total's part; it is left unknown.
        active: row.active !== null && row.active <= row.registered ? row.active : null,
        basis: 'eavs',
        source_url: edition.dataset.source_url,
        quote: registrationQuote(row.name, row.registeredText, asOf),
        checked_at: checkedAt,
      }),
    );
  }
  counts['eavs_rows'] = (counts['eavs_rows'] ?? 0) + out.size;
  return [...out.values()];
}

/** The registration rows of a state statistics reader's rows; a second row for one key is counted. */
export function stateRegistrations(
  rows: readonly StateStatisticsRow[],
  counts: Counts,
): BDistrictRegistration[] {
  const out = new Map<string, BDistrictRegistration>();
  for (const row of rows) {
    const sourceKey = `${row.districtKey}|${row.asOf}|state_statistics`;
    if (out.has(sourceKey)) {
      counts['state_stats_duplicate'] = (counts['state_stats_duplicate'] ?? 0) + 1;
      continue;
    }
    out.set(
      sourceKey,
      BDistrictRegistrationSchema.parse({
        source_key: sourceKey,
        district_key: row.districtKey,
        as_of: row.asOf,
        registered: row.registered,
        active: row.active !== null && row.active <= row.registered ? row.active : null,
        basis: 'state_statistics',
        source_url: row.sourceUrl,
        quote: registrationQuote(row.label, String(row.registered), row.asOf),
        checked_at: row.checkedAt,
      }),
    );
    const name = `state_stats_rows:${row.level}`;
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return [...out.values()];
}

export type S07RegistrationDeps = {
  /** `--fetch`: conditional requests of every file the state's sources name (A2 step 1). */
  readonly fetch: boolean;
  readonly loadEavs?: (
    ctx: RunContext,
    fetch: boolean,
  ) => Promise<readonly (EavsEditionRows | EavsUnavailable)[]>;
  readonly loadCtCrosswalk?: (
    ctx: RunContext,
    fetch: boolean,
  ) => Promise<CtCrosswalk | { reason: string }>;
  readonly loadStateStatistics?: () => Promise<StateStatisticsFile>;
  /** The registered readers; STATE_STATISTICS_READERS unless a test gives others. */
  readonly readers?: Readonly<Record<string, StateStatisticsReader>>;
};

/** Stage 7's registration step; `fetch` is the command's `--fetch`. */
export function makeS07Registration(deps: S07RegistrationDeps): StageModule {
  return {
    id: 's07-registration',
    milestone: 4,
    blockingChecks: [BASE_DISTRICTS_CHECK, EAVS_FILE_CHECK],
    async states(ctx) {
      return (await listStageStates(ctx, 's01-base')).filter((state) => state !== NATION);
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const keys = await loadStageRows(ctx, 's01-base', state, 'districts', DistrictKeySchema);
      const districts = new Set((keys ?? []).map((row) => row.source_key));
      const stateKey = [...districts].find((key) => key.startsWith(STATE_DISTRICT));
      if (keys === null || stateKey === undefined) {
        return {
          files: [],
          checks: [
            {
              name: BASE_DISTRICTS_CHECK,
              passed: false,
              detail: keys === null ? 'no stage 1 output' : 'no state district',
            },
          ],
          datasets: {},
        };
      }
      const stateFips = stateKey.slice(STATE_DISTRICT.length);
      const counts = emptyCounts();
      const checks: StageResult['checks'][number][] = [
        { name: BASE_DISTRICTS_CHECK, passed: true, detail: `districts=${String(districts.size)}` },
      ];
      const datasets: Record<string, StageResult['datasets'][string]> = {};
      const rows: BDistrictRegistration[] = [];

      // EAVS (A2 step 2). Connecticut's towns are coded by the former counties: the Census
      // Bureau's crosswalk gives their planning-region codes; without it they stay unmapped.
      let crosswalk: ReadonlyMap<string, string> | undefined;
      if (state === CT_CROSSWALK.state) {
        const read = await (deps.loadCtCrosswalk ?? loadCtCrosswalk)(ctx, deps.fetch);
        if ('codes' in read) {
          crosswalk = read.codes;
          datasets[CT_CROSSWALK.dataset] = read.dataset;
        }
      }
      for (const edition of await (deps.loadEavs ?? loadEavs)(ctx, deps.fetch)) {
        const name = `${EAVS_FILE_CHECK}:${edition.edition.dataset}`;
        if ('reason' in edition) {
          checks.push({ name, passed: false, detail: edition.reason });
          continue;
        }
        checks.push({ name, passed: true, detail: `edition ${edition.dataset.edition}` });
        datasets[edition.edition.dataset] = edition.dataset;
        appendAll(
          rows,
          eavsRegistrations({ edition, state, stateFips, districts, counts, crosswalk }),
        );
      }
      if (checks.some((check) => !check.passed)) {
        // A blocking check failed: the state's last good output and conflicts stay as they are.
        return { files: [], checks, datasets };
      }

      // The state's own statistics (A2 step 3), through each entry's registered reader.
      const register = await (deps.loadStateStatistics ?? loadStateStatistics)();
      const readers = deps.readers ?? STATE_STATISTICS_READERS;
      for (const entry of register.states.filter((item) => item.state === state)) {
        const reader = readers[entry.id];
        if (reader === undefined) {
          ctx.log.warn('registration.no_reader', { state, entry: entry.id });
          continue;
        }
        const read = await reader(ctx, entry, { districts, stateFips, fetch: deps.fetch });
        for (const [level, value] of Object.entries(read.unmapped)) {
          const counter = `state_stats_unmapped:${level}`;
          counts[counter] = (counts[counter] ?? 0) + value;
        }
        Object.assign(datasets, read.datasets);
        appendAll(rows, stateRegistrations(read.rows, counts));
      }

      // Agreement (A2 step 5): both rows are kept; each disagreement is a conflict row.
      const { conflicts, compared } = registrationConflicts(rows);
      counts['registration_conflict'] = conflicts.length;
      await writeConflicts(ctx, 's07-registration', state, conflicts);

      rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
      const coverage = Object.entries(counts)
        .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
        .sort((a, b) => byteOrder(a.name, b.name));
      checks.push({
        name: `${REGISTRATION_COUNTS_CHECK}:${state}`,
        passed: true,
        detail: coverage.map((row) => `${row.name}=${String(row.value)}`).join(' '),
      });
      ctx.log.info('registration.state', { state, rows: rows.length, compared, ...counts });
      const files = [
        await opts.out.writeRows(S07_REGISTRATION_FILES.registrations, rows),
        await opts.out.writeRows(S07_REGISTRATION_FILES.coverage, coverage),
      ];
      return { files, checks, datasets };
    },
  };
}

/** Stage 7's registration step over the stored files (no `--fetch`). */
export const s07Registration: StageModule = makeS07Registration({ fetch: false });
