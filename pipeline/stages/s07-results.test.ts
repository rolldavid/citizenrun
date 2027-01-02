// Stage 7's first pass over a MEDSL file: the precinct rows that hold a sum of other precincts are
// not counted. The excerpts are real rows of the New Jersey 2022 and 2024 and Mississippi 2022
// files; the ZZ rows are hand-written.
import { join } from 'node:path';
import { BElectorContestSchema, BResultSchema } from '@citizenrun/shared';
import type { BElectorContest, BResult } from '@citizenrun/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { StageId, StageModule, StageResult } from '../lib/runner.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from '../sources/dataset.ts';
import { scriptedRun } from '../sources/dataset.fixtures.ts';
import { readMedslLocalRows } from '../sources/medsl-local.ts';
import { readMedslRows } from '../sources/medsl.ts';
import type { MedslYearSource } from '../sources/medsl.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type { StateRules } from '@citizenrun/rules';
import { district, office, officeRef } from '../bundle/testing/rows.ts';
import {
  CoverageRowSchema,
  RESULTS_LOW_PLACEMENT_MIN_CONTESTS,
  RESULTS_LOW_PLACEMENT_MIN_RATE,
  RESULTS_SHRINK_CHECK,
  adultsByOffice,
  archivedCertificationOf,
  checkResultsShrink,
  combineDistinctDistrictContests,
  electorPopularShrinkCheck,
  evaluateResultsExportChecksForLowPlacement,
  evaluateResultsLowPlacementAlarm,
  makeS07Results,
  overAdults,
  readNewestExport,
  resultsShrinkCheck,
  scanPrecincts,
} from './s07-results.ts';
import {
  UnverifiedElectionReviewLeadsReportSchema,
  unverifiedElectionLeadsKey,
} from '../sources/state-results/discovered-county-canvasses.ts';
import { ExportSidecarSchema, exportKey } from '../sources/state-results/store.ts';
import { SOURCE as tnSosResults } from '../sources/state-results/tn.ts';
import { tnRutherfordResults } from '../sources/state-results/tn-rutherford.ts';
import { ResultsFormatError } from '../sources/state-results/types.ts';
import { wiCountyCanvassResults } from '../sources/state-results/wi-county-canvass.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { ELECTOR_RESULTS_FILE, PRESIDENT_SLUG } from './s07-results-president.ts';
import type { PrecinctVerdict } from './s07-results.ts';
import { hasHistoryMode } from './s03-contests.ts';
import { OFFICE_REFS_FILE } from './shared/office-ref.ts';
import { loadSeatVotes } from './shared/seat-votes.ts';
import { loadStageRows } from './shared/stage-io.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');

function linesOf(text: string): AsyncIterable<string> {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return (async function* () {
    await Promise.resolve();
    yield* lines;
  })();
}

async function excerpt(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes).toString('utf8');
}

/** Each candidate's counted votes and how many rows each verdict took, as the second pass sees them. */
async function counted(
  text: string,
  state: string,
): Promise<{ votes: Record<string, number>; verdicts: Partial<Record<PrecinctVerdict, number>> }> {
  const scan = await scanPrecincts(linesOf(text), state);
  const votes: Record<string, number> = {};
  const verdicts: Partial<Record<PrecinctVerdict, number>> = {};
  for await (const item of readMedslRows(linesOf(text), state)) {
    if ('skip' in item) continue;
    const verdict = scan.verdict(item);
    verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
    if (verdict === 'count') {
      votes[item.candidate] = (votes[item.candidate] ?? 0) + item.votes;
    }
  }
  return { votes, verdicts };
}

const ZZ_HEADER =
  'year,stage,special,state_po,office,district,candidate,party_simplified,writein,votes,magnitude,date,dataverse,mode,county_fips,jurisdiction_fips,precinct';

function zz(rows: readonly string[]): string {
  return `${[ZZ_HEADER, ...rows].join('\n')}\n`;
}

/** One ZZ row of a 2024 general contest. */
function row(
  office: string,
  candidate: string,
  votes: number,
  precinct: string,
  opts: { county?: string; mode?: string } = {},
): string {
  const dataverse = office === 'US SENATE' ? 'SENATE' : office === 'US HOUSE' ? 'HOUSE' : 'STATE';
  const district = office === 'US HOUSE' ? '001' : 'STATEWIDE';
  const county = opts.county ?? '99001';
  return `2024,GEN,FALSE,ZZ,${office},${district},${candidate},,FALSE,${String(votes)},1,2024-11-05,${dataverse},${opts.mode ?? 'TOTAL'},${county},${county},${precinct}`;
}

describe('scanPrecincts', () => {
  it('leaves out the county and district total rows New Jersey writes beside its 2022 municipalities', async () => {
    // District 1's rows hold Burlington, Camden and Gloucester County totals and a "District 1
    // Totals" row beside the municipalities; the district total row is the state's figure.
    const { votes, verdicts } = await counted(
      await excerpt('medsl-2022-nj-house-1-excerpt.csv'),
      'NJ',
    );
    expect(votes).toEqual({
      'DONALD W NORCROSS': 139_559,
      'CLAIRE GUSTAFSON': 78_794,
      'PATRICIA KLINE': 3_343,
      'ISAIAH FLETCHER': 1_546,
      'ALLEN J CANNON': 642,
    });
    // Four total rows for each of the five candidates.
    expect(verdicts.aggregate_precinct).toBe(20);
    expect(verdicts.subtotal_precinct).toBeUndefined();
  });

  it('leaves out the municipality rows Bergen County writes beside its 2024 precincts', async () => {
    // "Allendale" holds the sum of "Allendale 1" to "Allendale 4" and "Allendale Provisional";
    // "Englewood Cliffs" sits inside "Englewood", and Rockleigh's row is two votes off its parts.
    const { votes, verdicts } = await counted(
      await excerpt('medsl-2024-nj-bergen-excerpt.csv'),
      'NJ',
    );
    expect(votes).toEqual({
      'JOSH GOTTHEIMER': 12_695,
      'MARY JO GUINCHARD': 5_827,
      'BEAU FORTE': 130,
      'AAMIR ARIF': 173,
      'JAMES TOSONE': 116,
    });
    // Allendale, Alpine, Englewood, Englewood Cliffs and Rockleigh, for each of five candidates.
    expect(verdicts.subtotal_precinct).toBe(25);
    expect(verdicts.aggregate_precinct).toBeUndefined();
    expect(verdicts.mode_breakdown).toBeGreaterThan(0);
  });

  it("leaves out the TOTAL precinct Mississippi writes beside Yazoo County's 2022 precincts", async () => {
    const { votes, verdicts } = await counted(
      await excerpt('medsl-2022-ms-yazoo-excerpt.csv'),
      'MS',
    );
    expect(votes).toEqual({ 'BENNIE G THOMPSON': 2_384, 'BRIAN FLOWERS': 2_787 });
    expect(verdicts.aggregate_precinct).toBe(2);
  });

  it('keeps a county total that stands alone and a total row of a candidate with no precinct rows', async () => {
    const { votes, verdicts } = await counted(
      zz([
        // A county that reports only its total.
        row('US SENATE', 'Fixture Alpha', 400, 'TOTAL', { county: '99003' }),
        row('US SENATE', 'Fixture Beta', 300, 'TOTAL', { county: '99003' }),
        // Precincts, and votes restored to one candidate as a county row of their own.
        row('US SENATE', 'Fixture Alpha', 100, 'P1'),
        row('US SENATE', 'Fixture Beta', 50, 'P1'),
        row('US SENATE', 'Fixture Gamma', 7, 'TOTAL (RESTORED)'),
      ]),
      'ZZ',
    );
    expect(votes).toEqual({ 'Fixture Alpha': 500, 'Fixture Beta': 350, 'Fixture Gamma': 7 });
    expect(verdicts).toEqual({ count: 5 });
  });

  it('keeps precincts that share the start of a name unless they are the sum in every contest', async () => {
    // "Wilton" and "Wilton City" are two places; their Senate counts match by chance, their
    // House counts do not, so both are counted in both contests.
    const shared = [
      row('US SENATE', 'Fixture Alpha', 150, 'Wilton'),
      row('US SENATE', 'Fixture Beta', 90, 'Wilton'),
      row('US SENATE', 'Fixture Alpha', 151, 'Wilton City'),
      row('US SENATE', 'Fixture Beta', 89, 'Wilton City'),
      row('US HOUSE', 'Fixture Delta', 120, 'Wilton'),
      row('US HOUSE', 'Fixture Echo', 110, 'Wilton'),
      row('US HOUSE', 'Fixture Delta', 60, 'Wilton City'),
      row('US HOUSE', 'Fixture Echo', 170, 'Wilton City'),
    ];
    expect((await counted(zz(shared), 'ZZ')).verdicts).toEqual({ count: 8 });
    // "Ward 2" is the sum of "Ward 2 A" and "Ward 2 B" in both contests: it is left out of both.
    const ward = [
      row('US SENATE', 'Fixture Alpha', 150, 'Ward 2'),
      row('US SENATE', 'Fixture Alpha', 100, 'Ward 2 A', { mode: 'ELECTION DAY' }),
      row('US SENATE', 'Fixture Alpha', 50, 'Ward 2 B', { mode: 'ELECTION DAY' }),
      row('US HOUSE', 'Fixture Delta', 90, 'Ward 2'),
      row('US HOUSE', 'Fixture Delta', 60, 'Ward 2 A', { mode: 'ELECTION DAY' }),
      row('US HOUSE', 'Fixture Delta', 30, 'Ward 2 B', { mode: 'ELECTION DAY' }),
    ];
    const { votes, verdicts } = await counted(zz(ward), 'ZZ');
    expect(votes).toEqual({ 'Fixture Alpha': 150, 'Fixture Delta': 90 });
    expect(verdicts).toEqual({ count: 4, subtotal_precinct: 2 });
  });

  it('keeps a small precinct whose few votes match the precincts named after it', async () => {
    const { verdicts } = await counted(
      zz([
        row('US SENATE', 'Fixture Alpha', 6, 'Failsafe'),
        row('US SENATE', 'Fixture Alpha', 5, 'Failsafe Provisional'),
      ]),
      'ZZ',
    );
    expect(verdicts).toEqual({ count: 2 });
  });

  it('still counts a TOTAL row once beside its mode rows', async () => {
    const { votes, verdicts } = await counted(
      zz([
        row('US SENATE', 'Fixture Alpha', 700, 'P1'),
        row('US SENATE', 'Fixture Alpha', 500, 'P1', { mode: 'ELECTION DAY' }),
        row('US SENATE', 'Fixture Alpha', 200, 'P1', { mode: 'ABSENTEE' }),
      ]),
      'ZZ',
    );
    expect(votes).toEqual({ 'Fixture Alpha': 700 });
    expect(verdicts).toEqual({ count: 1, mode_breakdown: 2 });
  });
  it('scans a 2022 blank-dataverse local contest under LOCAL, as the LOCAL reader yields it', async () => {
    const header =
      'year,stage,special,state_po,office,district,candidate,party_simplified,writein,votes,magnitude,date,dataverse,mode,county_fips,county_name,jurisdiction_fips,jurisdiction_name,precinct';
    const local = (candidate: string, votes: number, precinct: string, mode = 'TOTAL') =>
      `2022,GEN,FALSE,ZZ,FIXTURE COUNTY COMMISSIONER,,${candidate},,FALSE,${String(votes)},1,2022-11-08,,${mode},99001,FIXTURE COUNTY,99001,FIXTURE COUNTY,${precinct}`;
    const text = `${[
      header,
      local('Fixture Alpha', 300, 'P1'),
      local('Fixture Alpha', 200, 'P2'),
      // The county's sum beside its precincts, and a mode breakdown beside a total.
      local('Fixture Alpha', 500, 'FIXTURE COUNTY TOTALS'),
      local('Fixture Alpha', 120, 'P1', 'ELECTION DAY'),
    ].join('\n')}\n`;
    const scan = await scanPrecincts(linesOf(text), 'ZZ');
    const verdicts: Record<string, PrecinctVerdict> = {};
    let votes = 0;
    for await (const item of readMedslLocalRows(linesOf(text), 'ZZ')) {
      if ('skip' in item) continue;
      expect(item.dataverse).toBe('LOCAL');
      const verdict = scan.verdict(item);
      verdicts[`${item.precinctKey ?? ''}|${item.mode ?? ''}`] = verdict;
      if (verdict === 'count') votes += item.votes;
    }
    expect(verdicts).toEqual({
      '99001|99001|P1|TOTAL': 'count',
      '99001|99001|P2|TOTAL': 'count',
      '99001|99001|FIXTURE COUNTY TOTALS|TOTAL': 'aggregate_precinct',
      '99001|99001|P1|ELECTION DAY': 'mode_breakdown',
    });
    expect(votes).toBe(500);
  });
});

describe('the voting-age guard', () => {
  const adults = adultsByOffice(
    [
      { slug: 'nj-us-representative-district-7', district_key: 'tiger:cd:3407' },
      { slug: 'nj-us-representative-district-7', district_key: 'tiger:cd:3407' },
      { slug: 'nj-governor', district_key: 'tiger:state:34' },
    ],
    [
      { source_key: 'tiger:cd:3407', population_18: 609_441 },
      { source_key: 'tiger:state:34', population_18: null },
    ],
  );

  it("skips a contest that counts more votes than its district's adults", () => {
    // New Jersey District 7's 2022 total read three times over.
    expect(
      overAdults({ office_key: 'nj-us-representative-district-7', total_votes: 930_279 }, adults),
    ).toBe(true);
    expect(
      overAdults({ office_key: 'nj-us-representative-district-7', total_votes: 310_093 }, adults),
    ).toBe(false);
  });

  it('scales the adult cap by seats_up for multi-seat contests while keeping single-seat strict', () => {
    // Voting-age population is 609,441. A 2-seat contest allows up to 1,218,882 total votes.
    expect(
      overAdults(
        { office_key: 'nj-us-representative-district-7', total_votes: 930_279 },
        adults,
        2,
      ),
    ).toBe(false);
    expect(
      overAdults(
        { office_key: 'nj-us-representative-district-7', total_votes: 1_218_882 },
        adults,
        2,
      ),
    ).toBe(false);
    expect(
      overAdults(
        { office_key: 'nj-us-representative-district-7', total_votes: 1_218_883 },
        adults,
        2,
      ),
    ).toBe(true);
    // Single-seat (1) or null/missing seats_up stays strictly capped at 1x adult population.
    expect(
      overAdults(
        { office_key: 'nj-us-representative-district-7', total_votes: 609_442 },
        adults,
        1,
      ),
    ).toBe(true);
    expect(
      overAdults(
        { office_key: 'nj-us-representative-district-7', total_votes: 609_442 },
        adults,
        null,
      ),
    ).toBe(true);
  });

  it('keeps a contest whose district has no known voting-age population', () => {
    expect(adults.has('nj-governor')).toBe(false);
    expect(overAdults({ office_key: 'nj-governor', total_votes: 9_000_000 }, adults)).toBe(false);
    expect(
      overAdults({ office_key: 'nj-us-representative-district-7', total_votes: null }, adults),
    ).toBe(false);
  });
});

describe('archivedCertificationOf (amendment A1)', () => {
  const SCHEDULED = officeRef('zz-fixture-county-commission', {
    schedule: 'fixture-schedule',
    track_set: 'fixture-tracks',
  });
  const UNSCHEDULED = officeRef('zz-fixture-placeholder');

  /** Made-up rules: a certification date for 2022 on, no rule served before 2022. */
  function rules(validFrom = '2022-01-01'): StateRules {
    const partial: Pick<StateRules, 'certificationDate'> = {
      certificationDate({ contest }) {
        if (contest.date < '2022-01-01') throw new RangeError('no rules for that year');
        return {
          value: `${contest.date.slice(0, 4)}-12-01`,
          citation: {
            citation: 'Fixture Code 1-1',
            sourceUrl: 'https://example.test/code',
            quote: 'The canvass is certified by the first of December.',
            validFrom,
            validTo: null,
          },
        };
      },
    };
    return partial as StateRules;
  }

  const contest = (officeSlug: string, date: string) => ({
    officeSlug,
    date,
    kind: 'general' as const,
    party: null,
  });

  it("the rules module's date for a year it serves", () => {
    const of = archivedCertificationOf('ZZ', [SCHEDULED], rules());
    expect(of(contest(SCHEDULED.slug, '2022-11-08'))).toBe('2022-12-01');
  });

  it('null for a year the module does not serve, or a rule not yet in force', () => {
    const served = archivedCertificationOf('ZZ', [SCHEDULED], rules());
    expect(served(contest(SCHEDULED.slug, '2018-11-06'))).toBeNull();
    const later = archivedCertificationOf('ZZ', [SCHEDULED], rules('2024-01-01'));
    expect(later(contest(SCHEDULED.slug, '2022-11-08'))).toBeNull();
  });

  it('null with no module, no office reference, or an office with no schedule', () => {
    const none = archivedCertificationOf('ZZ', [SCHEDULED], null);
    expect(none(contest(SCHEDULED.slug, '2022-11-08'))).toBeNull();
    const of = archivedCertificationOf('ZZ', [SCHEDULED, UNSCHEDULED], rules());
    expect(of(contest('zz-unknown', '2022-11-08'))).toBeNull();
    expect(of(contest(UNSCHEDULED.slug, '2022-11-08'))).toBeNull();
  });

  it('the results stage has a history mode', () => {
    const stage = makeS07Results({ withScratchDb: () => Promise.reject(new Error('unused')) });
    expect(hasHistoryMode(stage)).toBe(true);
    expect(stage.withFrom(2018).id).toBe('s07-results');
  });
});

describe('results shrink guard and failed-year retention', () => {
  it('blocks states whose results drop by more than 5% and more than 25 rows', () => {
    const shrunkStates = [
      ['NC', 8_000, 4_630],
      ['GA', 1_515, 763],
      ['VA', 934, 329],
      ['SC', 1_102, 854],
      ['IN', 889, 699],
      ['NY', 668, 539],
      ['WA', 365, 257],
      ['SD', 215, 172],
    ] as const;
    for (const [state, previous, current] of shrunkStates) {
      const checked = checkResultsShrink(state, current, previous);
      expect(checked.passed).toBe(false);
      expect(checked.drop).toBe(previous - current);
      const check = resultsShrinkCheck(state, current, previous);
      expect(check.name).toBe(RESULTS_SHRINK_CHECK);
      expect(check.passed).toBe(false);
    }
  });

  it('passes minor fluctuations (<=25 rows or <=5%), growing states, and first runs', () => {
    const minorOrGrowing = [
      ['AZ', 323, 304],
      ['UT', 100, 90],
      ['IA', 200, 195],
      ['OR', 181, 176],
      ['IL', 300, 297],
      ['MA', 400, 397],
      ['CA', 1_000, 950],
      ['TX', 2_000, 1_900],
      ['NC', 4_630, 8_000],
      ['OR', 181, 427],
      ['KY', 258, 693],
    ] as const;
    for (const [state, previous, current] of minorOrGrowing) {
      expect(checkResultsShrink(state, current, previous).passed).toBe(true);
    }
    expect(checkResultsShrink('ZZ', 0, null).passed).toBe(true);
    expect(resultsShrinkCheck('ZZ', 10, null).detail).toBe('rows=10 previous=none');
    // Boundary: 26 rows and >5% fails; 25 rows even when >5% passes; 5.0% exact passes.
    expect(checkResultsShrink('ZZ', 74, 100).passed).toBe(false);
    expect(checkResultsShrink('ZZ', 75, 100).passed).toBe(true);
    expect(checkResultsShrink('ZZ', 949, 1_000).passed).toBe(false);
    expect(checkResultsShrink('ZZ', 950, 1_000).passed).toBe(true);
  });

  it('credits only refused or bad-label rows held by the previous output, and blocks later real drops', () => {
    const cleanRow = (key: string): Pick<BResult, 'source_key' | 'candidates'> => ({
      source_key: key,
      candidates: [{ name: 'Fixture Candidate', party: null, votes: 100, winner: true }],
    });
    const badLabelRow = (key: string): Pick<BResult, 'source_key' | 'candidates'> => ({
      source_key: key,
      candidates: [{ name: 'Rejected write-ins', party: null, votes: 12, winner: true }],
    });

    const cleanKeys = Array.from(
      { length: 822 },
      (_, i) => `mi-clean-${String(i)}|2026-11-03|general|`,
    );
    const badKeys = Array.from({ length: 83 }, (_, i) => `mi-bad-${String(i)}|2026-11-03|general|`);
    const guardKeys = Array.from(
      { length: 83 },
      (_, i) => `mi-guard-${String(i)}|2026-11-03|general|`,
    );

    // Without credit, dropping 905 -> 822 fails.
    expect(resultsShrinkCheck('MI', 822, 905).passed).toBe(false);

    // First run after filtering previously-stored "Rejected write-ins" rows: previous output held
    // all 83 bad-label rows, so crediting them passes the shrink check.
    const previousWithBadLabels = [...cleanKeys.map(cleanRow), ...badKeys.map(badLabelRow)];
    const firstFilterRun = resultsShrinkCheck('MI', 822, 905, {
      refusedKeys: [],
      currentKeys: new Set(cleanKeys),
      previousRows: previousWithBadLabels,
    });
    expect(firstFilterRun.passed).toBe(true);
    expect(firstFilterRun.detail).toBe('state=MI rows=822 refused_by_guard=83 previous=905 drop=0');

    // First run after guard refuses 83 rows that the previous output actually held: passes.
    const previousWithGuardRows = [...cleanKeys.map(cleanRow), ...guardKeys.map(cleanRow)];
    const firstGuardRun = resultsShrinkCheck('MI', 822, 905, {
      refusedKeys: guardKeys,
      currentKeys: new Set(cleanKeys),
      previousRows: previousWithGuardRows,
    });
    expect(firstGuardRun.passed).toBe(true);
    expect(firstGuardRun.detail).toBe('state=MI rows=822 refused_by_guard=83 previous=905 drop=0');

    // Genuine drop alongside previously-held refused rows still blocks.
    const realDropWithCredit = resultsShrinkCheck('MI', 700, 905, {
      refusedKeys: guardKeys,
      currentKeys: new Set(cleanKeys.slice(0, 700)),
      previousRows: previousWithGuardRows,
    });
    expect(realDropWithCredit.passed).toBe(false);
    expect(realDropWithCredit.detail).toBe(
      'state=MI rows=700 refused_by_guard=83 previous=905 drop=122',
    );

    // Subsequent run: previous output now holds only the 822 clean rows (no bad labels or refused
    // keys). When 82 real rows vanish (822 -> 740) while the same 83 bad keys are refused again,
    // zero rows are credited and the shrink check MUST block.
    const previousCleanOnly = cleanKeys.map(cleanRow);
    const secondRunRealDrop = resultsShrinkCheck('MI', 740, 822, {
      refusedKeys: [...guardKeys, ...badKeys],
      currentKeys: new Set(cleanKeys.slice(0, 740)),
      previousRows: previousCleanOnly,
    });
    expect(secondRunRealDrop.passed).toBe(false);
    expect(secondRunRealDrop.detail).toBe('state=MI rows=740 previous=822 drop=82');

    // A refused key that still exists in the new output (e.g. kept from another source) is never
    // double-credited.
    const doubleCreditAttempt = resultsShrinkCheck('MI', 740, 822, {
      refusedKeys: cleanKeys.slice(0, 83),
      currentKeys: new Set(cleanKeys.slice(0, 740)),
      previousRows: previousCleanOnly,
    });
    expect(doubleCreditAttempt.passed).toBe(false);
    expect(doubleCreditAttempt.detail).toBe('state=MI rows=740 previous=822 drop=82');
  });

  function stageWriter(
    id: StageId,
    files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
    datasets: StageResult['datasets'] = {},
  ): StageModule {
    return {
      id,
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ', 'OH']),
      async run(_ctx, _state, opts) {
        const written: StageResult['files'][number][] = [];
        for (const [name, rows] of Object.entries(files)) {
          written.push(await opts.out.writeRows(name, rows));
        }
        return { files: written, checks: [], datasets };
      },
    };
  }

  async function seedBaseState(
    run: ReturnType<typeof scriptedRun>,
    state = 'ZZ',
    fips = '99',
  ): Promise<void> {
    const stateDistrict = district(`tiger:state:${fips}`, {
      name: 'Fixture State',
      level: 'state',
      population: 1_000_000,
      population_18: 800_000,
    });
    const senateClass1Ref = officeRef('zz-us-senator-class-1', {
      office_type_id: 'us-senate',
      jurisdiction_key: `state:${state}`,
      district_key: `tiger:state:${fips}`,
    });
    const senateClass3Ref = officeRef('zz-us-senator-class-3', {
      office_type_id: 'us-senate',
      jurisdiction_key: `state:${state}`,
      district_key: `tiger:state:${fips}`,
    });
    const senateClass1Office = office(senateClass1Ref.slug, {
      office_type_id: 'us-senate',
      title: 'U.S. Senator (Class 1)',
      term_years: 6,
      partisan: true,
    });
    const senateClass3Office = office(senateClass3Ref.slug, {
      office_type_id: 'us-senate',
      title: 'U.S. Senator (Class 3)',
      term_years: 6,
      partisan: true,
    });
    await runStage(
      stageWriter('s01-base', { districts: [stateDistrict], geometry: [] }),
      run.ctx,
      [state],
      { dryRun: false },
    );
    await runStage(
      stageWriter('s02-known', {
        [OFFICE_REFS_FILE]: [senateClass1Ref, senateClass3Ref],
        offices: [senateClass1Office, senateClass3Office],
      }),
      run.ctx,
      [state],
      { dryRun: false },
    );
  }

  it('keeps who won each legislative seat by the number of its year, whatever is read later', async () => {
    const run = scriptedRun(() => ({ kind: 'error', status: 404, reason: 'http_status' }));
    await seedBaseState(run, 'OH', '39');
    const row = (year: number, day: string, rest: string) =>
      `${String(year)},GEN,FALSE,OH,STATE HOUSE,${rest},1,${day},STATE,TOTAL,39049,39049,P1`;
    const files: Record<number, string[]> = {
      2018: [
        ZZ_HEADER,
        row(2018, '2018-11-06', '026,LEE MARSH,DEMOCRAT,FALSE,600'),
        row(2018, '2018-11-06', '026,SAM ORTIZ,REPUBLICAN,FALSE,400'),
      ],
      2022: [ZZ_HEADER, row(2022, '2022-11-08', '002,SAM ORTIZ,DEMOCRAT,FALSE,700')],
    };
    const url = (year: number) => `https://doi.org/10.7910/DVN/FIX${String(year)}`;
    for (const year of [2018, 2022]) {
      await run.bucket.putJson(
        bucketKeys.dataset(`medsl-precinct-${String(year)}`, 'fixture', EDITION_RECORD_FILE),
        {
          dataset: `medsl-precinct-${String(year)}`,
          edition: 'fixture',
          downloaded_on: '2026-11-01',
          source_url: url(year),
          seeded: false,
          files: [],
        },
        EditionRecordSchema,
      );
    }
    const read = async (part: 'medsl' | 'state', years: readonly number[]) => {
      const stage = makeS07Results({
        withScratchDb: () => Promise.reject(new Error('unused')),
        resultsHosts: () => Promise.resolve(new Set()),
        loadUnits: () => Promise.resolve([]),
        runStateResults: () =>
          Promise.resolve({
            rows: [],
            datasets: {},
            check: { name: 'results_export:OH', passed: true, detail: 'none' },
            coverage: { status: 'none', dates: 0, contests: 0, mapped: 0, unmapped: 0, skipped: 0 },
          }),
        readNewestExport: () => Promise.resolve(),
        loadMedslYear: async (ctx, year): Promise<MedslYearSource> => {
          const datasetId = `medsl-precinct-${String(year)}`;
          if (!years.includes(year)) return { status: 'failed', datasetId, detail: 'blocked_host' };
          await readEditionRecord(ctx, datasetId, 'fixture');
          return {
            status: 'ok',
            datasetId,
            edition: 'fixture',
            sourceUrl: url(year),
            lines: async function* () {
              await Promise.resolve();
              yield* files[year] ?? [];
            },
          };
        },
      });
      const { exitCode } = await runStage(stage, run.ctx, ['OH'], { dryRun: false, part });
      expect(exitCode).toBe(0);
      return (await loadSeatVotes(run.ctx, 'OH')).map((vote) => [
        vote.district,
        vote.election_date,
        vote.winners,
      ]);
    };
    const both = [
      ['26', '2018-11-06', ['LEE MARSH']],
      ['2', '2022-11-08', ['SAM ORTIZ']],
    ];
    expect(await read('medsl', [2018, 2022])).toEqual(both);
    expect(await read('medsl', [2022])).toEqual(both);
    expect(await read('state', [])).toEqual(both);
  });

  it('retains prior rows of a MEDSL year that fails on a later run', async () => {
    const run = scriptedRun(() => ({ kind: 'error', status: 404, reason: 'http_status' }));
    await seedBaseState(run);

    const url2022 = 'https://doi.org/10.7910/DVN/FIX22';
    const url2024 = 'https://doi.org/10.7910/DVN/FIX24';
    for (const [year, url] of [
      [2022, url2022],
      [2024, url2024],
    ] as const) {
      await run.bucket.putJson(
        bucketKeys.dataset(
          `medsl-precinct-${String(year)}`,
          `${String(year)}-05-01`,
          EDITION_RECORD_FILE,
        ),
        {
          dataset: `medsl-precinct-${String(year)}`,
          edition: `${String(year)}-05-01`,
          downloaded_on: '2026-11-01',
          source_url: url,
          seeded: false,
          files: [],
        },
        EditionRecordSchema,
      );
    }

    const csv2022 = [
      ZZ_HEADER,
      '2022,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Alpha,DEMOCRAT,FALSE,600,1,2022-11-08,SENATE,TOTAL,99001,99001,P1',
      '2022,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Beta,REPUBLICAN,FALSE,400,1,2022-11-08,SENATE,TOTAL,99001,99001,P1',
    ].join('\n');
    const csv2024 = [
      `${ZZ_HEADER},party_detailed`,
      '2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Gamma,DEMOCRAT,FALSE,700,1,2024-11-05,SENATE,TOTAL,99001,99001,P1,DEMOCRAT',
      '2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Delta,REPUBLICAN,FALSE,500,1,2024-11-05,SENATE,TOTAL,99001,99001,P1,REPUBLICAN',
    ].join('\n');

    const okSource = async (
      ctx: Parameters<NonNullable<Parameters<typeof makeS07Results>[0]['loadMedslYear']>>[0],
      year: 2022 | 2024,
      url: string,
      body: string,
    ): Promise<MedslYearSource> => {
      const datasetId = `medsl-precinct-${String(year)}`;
      const edition = `${String(year)}-05-01`;
      await readEditionRecord(ctx, datasetId, edition);
      return {
        status: 'ok',
        datasetId,
        edition,
        sourceUrl: url,
        lines: async function* () {
          await Promise.resolve();
          yield* body.split('\n');
        },
      };
    };

    const bothYears = makeS07Results({
      withScratchDb: () => Promise.reject(new Error('unused')),
      resultsHosts: () => Promise.resolve(new Set()),
      loadUnits: () => Promise.resolve([]),
      loadMedslYear: (ctx, year) => {
        if (year === 2022) return okSource(ctx, 2022, url2022, csv2022);
        if (year === 2024) return okSource(ctx, 2024, url2024, csv2024);
        return Promise.resolve({
          status: 'not_found',
          datasetId: `medsl-precinct-${String(year)}`,
          detail: 'no_dataset',
        });
      },
    });
    expect((await runStage(bothYears, run.ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
    const initialRows =
      (await loadStageRows(run.ctx, 's07-results', 'ZZ', 'results', BResultSchema)) ?? [];
    expect(initialRows.map((r) => r.source_key)).toEqual([
      'zz-us-senator-class-1|2024-11-05|general|',
      'zz-us-senator-class-3|2022-11-08|general|',
    ]);

    // Now 2022 fails while 2024 stays readable: 2022's previous row and dataset entry are kept.
    const outage2022 = makeS07Results({
      withScratchDb: () => Promise.reject(new Error('unused')),
      resultsHosts: () => Promise.resolve(new Set()),
      loadUnits: () => Promise.resolve([]),
      loadMedslYear: (ctx, year) => {
        if (year === 2022) {
          return Promise.resolve({
            status: 'failed',
            datasetId: 'medsl-precinct-2022',
            detail: 'blocked_host',
          });
        }
        if (year === 2024) return okSource(ctx, 2024, url2024, csv2024);
        return Promise.resolve({
          status: 'not_found',
          datasetId: `medsl-precinct-${String(year)}`,
          detail: 'no_dataset',
        });
      },
    });
    const after = await runStage(outage2022, run.ctx, ['ZZ'], { dryRun: false });
    expect(after.exitCode).toBe(0);
    const keptRows =
      (await loadStageRows(run.ctx, 's07-results', 'ZZ', 'results', BResultSchema)) ?? [];
    expect(keptRows.map((r) => r.source_key)).toEqual([
      'zz-us-senator-class-1|2024-11-05|general|',
      'zz-us-senator-class-3|2022-11-08|general|',
    ]);
    const meta = await readStageMeta(run.bucket, 's07-results', 'ZZ');
    expect(meta?.datasets['medsl-precinct-2022']?.source_url).toBe(url2022);
    const coverage =
      (await loadStageRows(run.ctx, 's07-results', 'ZZ', 'coverage', CoverageRowSchema)) ?? [];
    expect(coverage).toContainEqual({ name: 'retained:medsl-precinct-2022', value: 1 });
  });

  it('blocks the stage and preserves previous output when results drop past the shrink threshold', async () => {
    const run = scriptedRun(() => ({ kind: 'error', status: 404, reason: 'http_status' }));
    await seedBaseState(run);
    const url2024 = 'https://doi.org/10.7910/DVN/FIX24';
    await run.bucket.putJson(
      bucketKeys.dataset('medsl-precinct-2024', '2024-05-01', EDITION_RECORD_FILE),
      {
        dataset: 'medsl-precinct-2024',
        edition: '2024-05-01',
        downloaded_on: '2026-11-01',
        source_url: url2024,
        seeded: false,
        files: [],
      },
      EditionRecordSchema,
    );

    // Seed a previous output with 100 results rows.
    const priorResults: BResult[] = Array.from({ length: 100 }, (_, i) => {
      const day = String((i % 28) + 1).padStart(2, '0');
      const month = String(Math.floor(i / 28) + 1).padStart(2, '0');
      const date = `2024-${month}-${day}`;
      return BResultSchema.parse({
        source_key: `zz-office-${String(i)}|${date}|general|`,
        office_key: `zz-office-${String(i)}`,
        election_key: null,
        election_date: date,
        kind: 'general',
        party: null,
        total_votes: 100,
        winner_votes: 100,
        margin_votes: 100,
        contested: false,
        candidates: [{ name: 'Fixture Candidate', party: null, votes: 100, winner: true }],
        certified: true,
        turnout_class: 'presidential_general',
        source_url: url2024,
        checked_at: '2026-11-01T12:00:00.000Z',
      });
    });
    await runStage(
      stageWriter('s07-results', { results: priorResults, unmapped: [], coverage: [] }),
      run.ctx,
      ['ZZ'],
      { dryRun: false },
    );
    const beforeMeta = await readStageMeta(run.bucket, 's07-results', 'ZZ');
    expect(beforeMeta?.files.find((f) => f.name === 'results')?.rows).toBe(100);

    // Run stage producing only 1 row (drop of 99 rows, 99% -> blocked by results_shrink).
    const csv2024 = [
      `${ZZ_HEADER},party_detailed`,
      '2024,GEN,FALSE,ZZ,US SENATE,STATEWIDE,Fixture Gamma,DEMOCRAT,FALSE,700,1,2024-11-05,SENATE,TOTAL,99001,99001,P1,DEMOCRAT',
    ].join('\n');
    const stage = makeS07Results({
      withScratchDb: () => Promise.reject(new Error('unused')),
      resultsHosts: () => Promise.resolve(new Set()),
      loadUnits: () => Promise.resolve([]),
      loadMedslYear: async (ctx, year) => {
        if (year !== 2024) {
          return {
            status: 'not_found',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: 'no_dataset',
          };
        }
        await readEditionRecord(ctx, 'medsl-precinct-2024', '2024-05-01');
        return {
          status: 'ok',
          datasetId: 'medsl-precinct-2024',
          edition: '2024-05-01',
          sourceUrl: url2024,
          lines: async function* () {
            await Promise.resolve();
            yield* csv2024.split('\n');
          },
        };
      },
    });
    const failed = await runStage(stage, run.ctx, ['ZZ'], { dryRun: false });
    expect(failed.exitCode).toBe(1);
    expect(failed.summaries[0]?.failedChecks).toEqual([RESULTS_SHRINK_CHECK]);
    expect(await readStageMeta(run.bucket, 's07-results', 'ZZ')).toEqual(beforeMeta);
  });

  it('blocks the national US president run when >5% or >=3 states lose popular vote counts even if row count stays constant', async () => {
    const electorRow = (
      state: string,
      year: number,
      totalVotes: number | null,
    ): BElectorContest => {
      const date = year === 2024 ? '2024-11-05' : '2020-11-03';
      return BElectorContestSchema.parse({
        source_key: `${PRESIDENT_SLUG}|${date}|${state}`,
        office_key: PRESIDENT_SLUG,
        election_key: null,
        election_date: date,
        state,
        unit: 'state',
        allocation: 'statewide',
        electoral_votes: 3,
        total_votes: totalVotes,
        winner_votes: totalVotes,
        margin_votes: totalVotes,
        certified: true,
        ballot_tracks: [],
        source_url: 'https://medsl.example.test/president.csv',
        checked_at: '2026-12-20T12:00:00.000Z',
        candidates:
          totalVotes === null
            ? null
            : [
                {
                  name: 'Fixture Nominee',
                  party: 'democratic',
                  votes: totalVotes,
                  electoral_votes: 3,
                  winner: true,
                },
              ],
        field_meta: {},
      });
    };

    const states50 = PIPELINE_STATES.slice(0, 50).map((s) => s.code);
    const prev50 = states50.map((st) => electorRow(st, 2024, 1000));
    // All 50 state rows stay present, but 2 lose popular votes (4% < 5% and 2 < 3 -> passes).
    const drop2 = states50.map((st, i) => electorRow(st, 2024, i < 2 ? null : 1000));
    expect(electorPopularShrinkCheck(drop2, prev50)).toMatchObject({
      name: RESULTS_SHRINK_CHECK,
      passed: true,
    });
    // All 50 state rows stay present, but 3 lose popular votes (6% > 5% and >=3 -> blocked).
    const drop3 = states50.map((st, i) => electorRow(st, 2024, i < 3 ? null : 1000));
    expect(electorPopularShrinkCheck(drop3, prev50)).toMatchObject({
      name: RESULTS_SHRINK_CHECK,
      passed: false,
    });
    // Per-year drop: 2020 drops from 36 -> 34 (5.56% > 5%) even while 2024 stays at 50 -> blocked.
    const prevMulti = [...prev50, ...states50.slice(0, 36).map((st) => electorRow(st, 2020, 1000))];
    const drop2020 = [
      ...prev50,
      ...states50.slice(0, 36).map((st, i) => electorRow(st, 2020, i < 2 ? null : 1000)),
    ];
    expect(electorPopularShrinkCheck(drop2020, prevMulti)).toMatchObject({
      name: RESULTS_SHRINK_CHECK,
      passed: false,
    });

    // End-to-end US run preserves previous output when popular vote states drop >= 3.
    const url2024 = 'https://medsl.example.test/2024.csv';
    const run = scriptedRun(() => undefined, new Date('2026-12-24T12:00:00.000Z'));
    await run.bucket.putJson(
      bucketKeys.dataset('medsl-precinct-2024', '2024-05-01', EDITION_RECORD_FILE),
      {
        dataset: 'medsl-precinct-2024',
        edition: '2024-05-01',
        downloaded_on: '2026-11-01',
        source_url: url2024,
        seeded: false,
        files: [],
      },
      EditionRecordSchema,
    );
    await runStage(
      stageWriter('s07-results', { [ELECTOR_RESULTS_FILE]: prev50, coverage: [] }),
      run.ctx,
      ['US'],
      { dryRun: false },
    );
    const beforeMeta = await readStageMeta(run.bucket, 's07-results', 'US');

    const presidentCsv = [
      `${ZZ_HEADER},party_detailed`,
      '2024,GEN,FALSE,DE,US PRESIDENT,STATEWIDE,Fixture Nominee,DEMOCRAT,FALSE,900,1,2024-11-05,PRESIDENT,TOTAL,10001,10001,P1,DEMOCRAT',
    ].join('\n');
    const stage = makeS07Results({
      withScratchDb: () => Promise.reject(new Error('unused')),
      resultsHosts: () => Promise.resolve(new Set()),
      loadUnits: () => Promise.resolve([]),
      loadMedslYear: async (ctx, year, state) => {
        if (year !== 2024 || state !== 'DE') {
          return {
            status: 'not_found',
            datasetId: `medsl-precinct-${String(year)}`,
            detail: 'no_dataset',
          };
        }
        await readEditionRecord(ctx, 'medsl-precinct-2024', '2024-05-01');
        return {
          status: 'ok',
          datasetId: 'medsl-precinct-2024',
          edition: '2024-05-01',
          sourceUrl: url2024,
          lines: async function* () {
            await Promise.resolve();
            yield* presidentCsv.split('\n');
          },
        };
      },
    });
    const blocked = await runStage(stage, run.ctx, ['US'], { dryRun: false });
    expect(blocked.exitCode).toBe(1);
    expect(blocked.summaries[0]?.failedChecks).toEqual([RESULTS_SHRINK_CHECK]);
    expect(await readStageMeta(run.bucket, 's07-results', 'US')).toEqual(beforeMeta);
  });

  it('holds unreadable Wisconsin county canvass files with county FIPS logged and lets other WI counties pass', async () => {
    const run = scriptedRun(() => undefined, new Date('2026-12-28T12:00:00.000Z'));
    const captured = captureLogger();
    const ctx = { ...run.ctx, log: captured.log };
    const date = '2026-11-03';
    const goodBody = Buffer.from(
      [
        'Summary Statement of the Board of Canvassers',
        'Official Results - November 3, 2026 General Election',
        'Portage County, Wisconsin',
        'Sheriff',
        'Vote for 1',
        'Jordan Ellis (DEM) 12,400',
        'Morgan Shaw (REP) 10,100',
        'Total Votes Cast 22,500',
      ].join('\n'),
      'utf8',
    );
    const badBody = Buffer.from(
      'Marquette County UNOFFICIAL Election Night Summary\nSheriff\nTaylor Reed 900\n',
      'utf8',
    );
    for (const [fileName, bytes] of [
      ['55077-canvass.txt', badBody],
      ['55097-canvass.txt', goodBody],
    ] as const) {
      const key = exportKey(wiCountyCanvassResults, date, '2026-11-15', fileName);
      const written = await run.bucket.putBytes(key, bytes, 'text/plain');
      await run.bucket.putJson(
        `${key}.json`,
        {
          url: `https://example.test/${fileName}`,
          fetched_at: '2026-11-15T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    }

    await expect(readNewestExport(ctx, 'WI')).resolves.toBeUndefined();
    expect(
      captured.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'results_export.county_held' &&
          line.parsed['state'] === 'WI' &&
          line.parsed['source'] === 'wi-county-canvass' &&
          line.parsed['county_fips'] === '55077',
      ),
    ).toBe(true);
  });

  it('holds one unreadable Tennessee source with a warning when another source is readable, and fails only when all sources are unreadable', async () => {
    const makeTnWorkbook = async (): Promise<Uint8Array> => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('SOFFICEL');
      ws.addRow([
        'COUNTY',
        'PRCTSEQ',
        'PRECINCT',
        'OFFICENAME',
        'ELECTDATE',
        'ELECTTYPE',
        'COL1HDG',
        'RNAME1',
        'PARTY1',
        'PVTALLY1',
        'COL2HDG',
        'RNAME2',
        'PARTY2',
        'PVTALLY2',
      ]);
      ws.addRow([
        'County Alpha',
        '0001',
        'Precinct 1',
        'United States Senate',
        '2026-11-03',
        'State General',
        '1',
        'Fixture Candidate A',
        'Republican',
        120,
        '2',
        'Fixture Candidate B',
        'Democratic',
        85,
      ]);
      return new Uint8Array(await wb.xlsx.writeBuffer());
    };

    const putStoredExport = async (
      run: ReturnType<typeof scriptedRun>,
      source: typeof tnSosResults,
      date: string,
      fileName: string,
      bytes: Uint8Array,
      contentType: string,
    ): Promise<void> => {
      const key = exportKey(source, date, '2026-11-25', fileName);
      const written = await run.bucket.putBytes(key, bytes, contentType);
      await run.bucket.putJson(
        `${key}.json`,
        {
          url: `https://example.test/${fileName}`,
          fetched_at: '2026-11-25T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    // Case 1: tn-sos-results is readable while tn-rutherford has an unreadable span-only page.
    const partialRun = scriptedRun(() => undefined, new Date('2026-12-31T12:00:00.000Z'));
    const partialLog = captureLogger();
    const partialCtx = { ...partialRun.ctx, log: partialLog.log };
    await putStoredExport(
      partialRun,
      tnSosResults,
      '2026-11-03',
      '20261103ResultsbyPrecinct.xlsx',
      await makeTnWorkbook(),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    await putStoredExport(
      partialRun,
      tnRutherfordResults,
      '2026-08-06',
      'Rutherford_ElecSumm_all.htm',
      Buffer.from(
        '<html><body><div><span>Span only layout without table</span></div></body></html>',
      ),
      'text/html',
    );

    await expect(readNewestExport(partialCtx, 'TN')).resolves.toBeUndefined();
    expect(
      partialLog.lines.some(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'results_export.source_held' &&
          line.parsed['state'] === 'TN' &&
          line.parsed['source'] === 'tn-rutherford',
      ),
    ).toBe(true);

    // Case 2: every stored source for TN is unreadable -> fails with ResultsFormatError.
    const allBadRun = scriptedRun(() => undefined, new Date('2026-12-31T12:00:00.000Z'));
    const allBadLog = captureLogger();
    const allBadCtx = { ...allBadRun.ctx, log: allBadLog.log };
    await putStoredExport(
      allBadRun,
      tnSosResults,
      '2026-11-03',
      '20261103ResultsbyPrecinct.xlsx',
      Buffer.from('not-a-valid-xlsx-file', 'utf8'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    await putStoredExport(
      allBadRun,
      tnRutherfordResults,
      '2026-08-06',
      'Rutherford_ElecSumm_all.htm',
      Buffer.from(
        '<html><body><div><span>Span only layout without table</span></div></body></html>',
      ),
      'text/html',
    );

    await expect(readNewestExport(allBadCtx, 'TN')).rejects.toBeInstanceOf(ResultsFormatError);
    expect(
      allBadLog.lines.filter(
        (line) =>
          line.parsed['level'] === 'warn' &&
          line.parsed['event'] === 'results_export.source_held' &&
          line.parsed['state'] === 'TN',
      ),
    ).toHaveLength(2);
  });

  it('delivers both winners when an Indiana county holds two commissioner district contests on one day', () => {
    const slug = 'in-fixture-county-board-of-commissioners';
    const sourceKey = `${slug}|2020-11-03|general|`;
    const makeRow = (
      district: string,
      winnerName: string,
      winnerVotes: number,
      loserName: string,
      loserVotes: number,
    ) => ({
      row: BResultSchema.parse({
        source_key: sourceKey,
        office_key: slug,
        election_key: null,
        election_date: '2020-11-03',
        kind: 'general',
        party: null,
        turnout_class: 'presidential_general',
        total_votes: winnerVotes + loserVotes,
        winner_votes: winnerVotes,
        margin_votes: winnerVotes - loserVotes,
        contested: true,
        candidates: [
          { name: winnerName, party: 'republican', votes: winnerVotes, winner: true },
          { name: loserName, party: 'democratic', votes: loserVotes, winner: false },
        ],
        certified: true,
        source_url: 'https://medsl.example.test/in-2020.csv',
        checked_at: '2026-12-28T12:00:00.000Z',
      }),
      origin: {
        year: 2020,
        dataverse: 'LOCAL',
        office: 'COUNTY COMMISSIONER',
        district,
        rows: 2,
      },
    });

    const combined = combineDistinctDistrictContests(
      [
        makeRow('01', 'Alice Mercer', 5000, 'Charles Owen', 4800),
        makeRow('03', 'Robert Vance', 4500, 'Diane Shaw', 3000),
      ],
      'IN',
      [{ slug, office_type_id: 'county-executive' }],
    );
    expect(combined).toHaveLength(1);
    const merged = combined[0]?.row;
    expect(merged?.total_votes).toBe(17300);
    expect(merged?.winner_votes).toBe(4500);
    expect(merged?.margin_votes).toBeNull();
    expect(merged?.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
      'Alice Mercer',
      'Robert Vance',
    ]);
    expect(merged?.candidates?.filter((c) => !c.winner).map((c) => c.name)).toEqual([
      'Charles Owen',
      'Diane Shaw',
    ]);
  });
});

describe('low-placement results telemetry alarm', () => {
  it('flags readers with >= 50 contests placing < 20% while leaving healthy and small sources quiet', () => {
    expect(RESULTS_LOW_PLACEMENT_MIN_CONTESTS).toBe(50);
    expect(RESULTS_LOW_PLACEMENT_MIN_RATE).toBe(0.2);

    // Below contest floor (49 contests, 0 placed) stays silent.
    expect(
      evaluateResultsLowPlacementAlarm({
        sourceId: 'clarity-enr',
        state: 'IA',
        contests: 49,
        placed: 0,
      }),
    ).toBeNull();

    // At 50 contests with 10 placed (exactly 20.0%) stays silent.
    expect(
      evaluateResultsLowPlacementAlarm({
        sourceId: 'clarity-enr',
        state: 'IA',
        contests: 50,
        placed: 10,
      }),
    ).toBeNull();

    // At 50 contests with 9 placed (18.0%) triggers structured alarm.
    expect(
      evaluateResultsLowPlacementAlarm({
        sourceId: 'clarity-enr',
        state: 'IA',
        contests: 50,
        placed: 9,
        reasons: {
          empty: 0,
          writeInOnly: 1,
          unresolved: 40,
          magnitude: 0,
          turnout: 0,
          sharedKey: 0,
        },
      }),
    ).toEqual({
      sourceId: 'clarity-enr',
      state: 'IA',
      contests: 50,
      placed: 9,
      placementRate: 0.18,
      placementPercent: 18,
      reasons: {
        empty: 0,
        writeInOnly: 1,
        unresolved: 40,
        magnitude: 0,
        turnout: 0,
        sharedKey: 0,
      },
    });

    // Documented knownReasons suppress the alarm.
    expect(
      evaluateResultsLowPlacementAlarm({
        sourceId: 'clarity-enr',
        state: 'IA',
        contests: 100,
        placed: 5,
        knownReasons: { 'clarity-enr': 'party-only export' },
      }),
    ).toBeNull();
  });

  it('evaluates per-source checks without mutating pass status and skips year/vote-day summaries', () => {
    const checks = [
      {
        name: 'results_export:IA:clarity-enr',
        passed: true,
        detail: JSON.stringify({ source: 'clarity-enr', contests: 100, mapped: 12 }),
      },
      {
        name: 'results_export:IA:ia-clarity-results',
        passed: true,
        detail: JSON.stringify({ source: 'ia-clarity-results', contests: 200, mapped: 140 }),
      },
      {
        name: 'results_export:IA:2025',
        passed: true,
        detail: JSON.stringify({ contests: 100, mapped: 5 }),
      },
      {
        name: 'results_export:IA:2025-11-04',
        passed: true,
        detail: JSON.stringify({ contests: 100, mapped: 5 }),
      },
    ];
    const { alarms } = evaluateResultsExportChecksForLowPlacement('IA', checks);
    expect(alarms).toEqual([
      {
        sourceId: 'clarity-enr',
        state: 'IA',
        contests: 100,
        placed: 12,
        placementRate: 0.12,
        placementPercent: 12,
      },
    ]);
    // Non-blocking: existing check objects stay untouched.
    expect(checks[0]?.passed).toBe(true);
  });
});

describe('discovered county canvasses and unverified election leads integration in s07-results', () => {
  function writeStageFiles(
    id: StageId,
    files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
  ): StageModule {
    return {
      id,
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['AZ']),
      async run(_ctx, _state, opts) {
        const written: StageResult['files'][number][] = [];
        for (const [name, rows] of Object.entries(files)) {
          written.push(await opts.out.writeRows(name, rows));
        }
        return { files: written, checks: [], datasets: {} };
      },
    };
  }

  it('merges non-colliding discovered canvass rows and persists unverified review leads without mutating curated keys', async () => {
    const run = scriptedRun(() => undefined, new Date('2026-12-20T12:00:00.000Z'));
    await runStage(
      writeStageFiles('s01-base', {
        districts: [
          district('tiger:state:04', {
            name: 'Arizona',
            level: 'state',
            population: 1_000_000,
            population_18: 800_000,
          }),
        ],
        geometry: [],
      }),
      run.ctx,
      ['AZ'],
      { dryRun: false },
    );
    await runStage(
      writeStageFiles('s02-known', {
        offices: [
          office('az-sample-mayor', { title: 'Mayor', office_type_id: 'mayor' }),
          office('az-curated-mayor', { title: 'Mayor', office_type_id: 'mayor' }),
        ],
        [OFFICE_REFS_FILE]: [
          officeRef('az-sample-mayor', {
            office_type_id: 'mayor',
            jurisdiction_key: 'state:AZ',
            district_key: 'tiger:state:04',
          }),
          officeRef('az-curated-mayor', {
            office_type_id: 'mayor',
            jurisdiction_key: 'state:AZ',
            district_key: 'tiger:state:04',
          }),
        ],
      }),
      run.ctx,
      ['AZ'],
      { dryRun: false },
    );

    const curatedRow = BResultSchema.parse({
      source_key: 'az-curated-mayor|2025-11-04|general|',
      office_key: 'az-curated-mayor',
      election_key: null,
      election_date: '2025-11-04',
      kind: 'general',
      party: null,
      total_votes: 500,
      winner_votes: 320,
      margin_votes: 140,
      contested: true,
      candidates: [
        { name: 'Curated Winner', party: null, votes: 320, winner: true },
        { name: 'Curated Challenger', party: null, votes: 180, winner: false },
      ],
      certified: true,
      turnout_class: 'odd_year_general',
      source_url: 'https://curated.example.gov/results.pdf',
      checked_at: '2026-12-20T12:00:00.000Z',
    });

    const discoveredNewRow = BResultSchema.parse({
      source_key: 'az-sample-mayor|2025-11-04|general|',
      office_key: 'az-sample-mayor',
      election_key: null,
      election_date: '2025-11-04',
      kind: 'general',
      party: null,
      total_votes: 900,
      winner_votes: 510,
      margin_votes: 120,
      contested: true,
      candidates: [
        { name: 'Alex Rivera', party: null, votes: 510, winner: true },
        { name: 'Jordan Ellis', party: null, votes: 390, winner: false },
      ],
      certified: true,
      turnout_class: 'odd_year_general',
      source_url: 'https://discovered.example.gov/2025-official-canvass.pdf',
      checked_at: '2026-12-20T12:00:00.000Z',
    });

    const collidingDiscoveredRow = BResultSchema.parse({
      ...curatedRow,
      total_votes: 999,
      winner_votes: 999,
      source_url: 'https://discovered.example.gov/colliding.pdf',
    });

    const stage = makeS07Results({
      withScratchDb: () => Promise.reject(new Error('unused')),
      resultsHosts: () => Promise.resolve(new Set()),
      loadUnits: () => Promise.resolve([]),
      readNewestExport: () => Promise.resolve(),
      runStateResults: () =>
        Promise.resolve({
          rows: [curatedRow],
          datasets: {},
          check: { name: 'results_export:AZ', passed: true, detail: 'loaded' },
          coverage: { status: 'loaded', dates: 1, contests: 1, mapped: 1, unmapped: 0, skipped: 0 },
        }),
      ingestDiscoveredCanvasses: () =>
        Promise.resolve({
          state: 'AZ',
          today: '2026-12-20',
          totalEligible: 2,
          sliceIndex: 0,
          totalSlices: 1,
          attempted: 2,
          parsed: 2,
          talliesCount: 2,
          resolvedRows: [discoveredNewRow, collidingDiscoveredRow],
          contestTerms: [],
          entries: [],
          timedOut: false,
          fetcherUnavailable: false,
          skippedUnofficial: 0,
          failed: 0,
          piiStrippedCount: 0,
        }),
    });

    const { exitCode } = await runStage(stage, run.ctx, ['AZ'], { dryRun: false, part: 'state' });
    expect(exitCode).toBe(0);

    const written =
      (await loadStageRows(run.ctx, 's07-results', 'AZ', 'results', BResultSchema)) ?? [];
    expect(written.map((r) => [r.source_key, r.total_votes])).toEqual([
      ['az-curated-mayor|2025-11-04|general|', 500],
      ['az-sample-mayor|2025-11-04|general|', 900],
    ]);

    // Unverified election review leads persisted with verified: false, auto_proof: false and zero no_vote rows created.
    expect(written.every((r) => r.no_vote === undefined || r.no_vote === null)).toBe(true);
    const leads = await run.bucket.getJson(
      unverifiedElectionLeadsKey('AZ'),
      UnverifiedElectionReviewLeadsReportSchema,
    );
    expect(leads).not.toBeNull();
    expect(leads?.verified).toBe(false);
    expect(leads?.auto_proof).toBe(false);
    expect(leads?.counts.off_ballot_cancel).toBeGreaterThan(0);
  });
});
