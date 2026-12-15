// Stage 7's first pass over a MEDSL file: the precinct rows that hold a sum of other precincts are
// not counted. The excerpts are real rows of the New Jersey 2022 and 2024 and Mississippi 2022
// files; the ZZ rows are hand-written.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMedslLocalRows } from '../sources/medsl-local.ts';
import { readMedslRows } from '../sources/medsl.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type { StateRules } from '@citizenrun/rules';
import { officeRef } from '../bundle/testing/rows.ts';
import {
  adultsByOffice,
  archivedCertificationOf,
  makeS07Results,
  overAdults,
  scanPrecincts,
} from './s07-results.ts';
import type { PrecinctVerdict } from './s07-results.ts';
import { hasHistoryMode } from './s03-contests.ts';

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
