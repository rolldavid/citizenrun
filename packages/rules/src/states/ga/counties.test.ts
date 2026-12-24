import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  GA_COUNTIES_FIXTURES,
  GA_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ga/counties/index.ts';
import {
  CLAYTON_SHERIFF,
  COBB_COMMISSION,
  PARTISAN_FIXTURE_OFFICES,
} from '../../__fixtures__/ga/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ga/counties/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  GA_COUNTY_CLEC,
  GA_COUNTY_PARTISAN,
  GA_COUNTY_RUN_PLAN_TYPES,
  gaCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('GA', gaCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(GA_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = GA_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const QUALIFYING_NEVER_ROLLS =
  'The qualifying week runs from the Monday of the eleventh week before the general primary (February 29 to March 7) to the Friday after it (March 4 to March 11), and 21-2-153(c)(1)(A) holds it notwithstanding legal holidays; no legal holiday falls in those days in any case.';
const NOTICE_NEVER_ROLLS =
  'The notice of candidacy runs from the Monday of the thirty-fifth week before the November election (February 29 to March 6) to the Friday after it, notwithstanding legal holidays (21-2-132(d)(3)); the nomination petition is due on the second Tuesday in July (July 8 to 14), on which no legal holiday falls, so 21-2-14 never moves it.';
const WRITE_IN_NEVER_ROLLS =
  'The write-in notice is due on the Tuesday after the first Monday in September (September 2 to 8), the day after Labor Day; no legal holiday falls on that Tuesday, so 21-2-14 never moves it.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_county_partisan.party_primary',
    trackSet: GA_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: QUALIFYING_NEVER_ROLLS },
  },
  {
    id: 'ga.ga_county_partisan.independent',
    trackSet: GA_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NOTICE_NEVER_ROLLS,
    },
  },
  {
    id: 'ga.ga_county_partisan.write_in',
    trackSet: GA_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'GA',
  rules,
  fixtures,
  declaredRules,
  officialHosts: [
    'legis.ga.gov',
    'fultoncountyga.gov',
    'claytoncountyga.gov',
    'decaturcountyga.gov',
    'rockdalecountyga.gov',
    'cobbcounty.gov',
  ],
  partisanOfficeTypes: [...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('GA', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${fixture.templateKey} on ${contest.date}`);
  }
  return found;
}

describe('Georgia counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(gaCountiesPart.family).toBe('counties');
    const ids = [...gaCountiesPart.schedules, ...gaCountiesPart.trackSets];
    expect(ids).toEqual([GA_COUNTY_PARTISAN, GA_COUNTY_CLEC, GA_COUNTY_PARTISAN, GA_COUNTY_CLEC]);
    // Each id is named by an entry of data/templates/ga/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/ga.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('ga_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of GA_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of GA_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'GA');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('district-attorney', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'O.C.G.A. § 21-2-153(c)(2)',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'O.C.G.A. § 21-2-131(a)(1)(A)',
    );
    assertRunPlanTemplate(template, 'GA');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county commissioner');
    }
    expect(template.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'O.C.G.A. § 21-2-131(b)(2)',
    );
    assertRunPlanTemplate(template, 'GA');
  });

  it('the 2026 qualifying week for a county office', () => {
    // From the 2026 fixtures: 9:00 a.m. Monday March 2 to noon Friday March 6, 2026.
    const track = trackOf(
      COBB_COMMISSION,
      { date: '2026-05-19', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-03-02',
      '2026-03-06',
      '12:00',
    ]);
    expect(track.closesOn.citation.citation).toBe('O.C.G.A. § 21-2-153(c)(1)(A)');
  });

  it('partisan candidates qualify with the party', () => {
    const track = trackOf(
      CLAYTON_SHERIFF,
      { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(track.whereToFile?.value).toContain('county party official');
    expect(track.whereToFile?.citation.citation).toBe('O.C.G.A. § 21-2-153(c)(2)');
    expect(track.whereToFile?.citation.quote).toContain(
      'a party official in a county with whom the candidates of such party for county elective offices shall qualify',
    );
  });

  it('the qualifying fee is a share of the salary', () => {
    const track = trackOf(
      CLAYTON_SHERIFF,
      { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(track.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(track.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(1)(A)');
    expect(track.alternatives).toEqual([
      expect.objectContaining({
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({
          value: { kind: 'percent_of_registered', percent: 1 },
        }),
      }),
    ]);
    expect(track.alternatives[0]?.signatures.citation.citation).toBe('O.C.G.A. § 21-2-153(a.1)(1)');
  });

  it('an independent files a notice in the qualifying week and a petition in July', () => {
    // Worked by hand from 21-2-132(d)(3) and (e): 246 days before Tuesday November 3, 2026 is
    // Monday March 2; the fourth Monday in June 2026 is June 22; the second Tuesday in July, July 14.
    const track = trackOf(
      COBB_COMMISSION,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect([
      track.opensOn?.value,
      track.closesOn.value,
      track.closesTime?.value,
      track.petitionOpens?.value,
      track.petitionDue?.value,
    ]).toEqual(['2026-03-02', '2026-03-06', '12:00', '2026-06-22', '2026-07-14']);
    expect(track.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
    expect(track.signatures?.citation.citation).toBe('O.C.G.A. § 21-2-170(b)');
    expect(track.whereToFile?.citation.citation).toBe('O.C.G.A. § 21-2-132(d)(3)');
  });

  it('county offices follow the even-year cycle with each runoff', () => {
    const sheriff = office(CLAYTON_SHERIFF, 'years');
    // Worked by hand from 21-2-2(15), 21-2-150 and 21-2-501(a)(1): November 7, 2028; 168 days
    // before it, Tuesday May 23, 2028; each runoff 28 days later.
    expect(refs(rules.contests({ office: sheriff, year: 2028 }))).toEqual([
      { date: '2028-05-23', kind: 'primary', party: 'democratic' },
      { date: '2028-05-23', kind: 'primary', party: 'republican' },
      { date: '2028-06-20', kind: 'primary_runoff', party: 'democratic' },
      { date: '2028-06-20', kind: 'primary_runoff', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
      { date: '2028-12-05', kind: 'general_runoff', party: null },
    ]);
    expect(rules.contests({ office: sheriff, year: 2027 })).toEqual([]);
  });

  it('a runoff follows its contest', () => {
    // Dates hand-copied from the 2024 and 2026 fixtures.
    const cases: readonly [FixtureOffice, number, string, string][] = [
      [CLAYTON_SHERIFF, 2024, '2024-06-18', '2024-12-03'],
      [COBB_COMMISSION, 2026, '2026-06-16', '2026-12-01'],
    ];
    for (const [fixture, year, primaryRunoff, novemberRunoff] of cases) {
      const contests = rules.contests({ office: office(fixture, 'runoff'), year });
      const runoffs = contests.filter((c) => c.kind.endsWith('_runoff'));
      expect(runoffs.map((c) => [c.date, c.kind, c.party])).toEqual([
        [primaryRunoff, 'primary_runoff', 'democratic'],
        [primaryRunoff, 'primary_runoff', 'republican'],
        [novemberRunoff, 'general_runoff', null],
      ]);
      for (const runoff of runoffs) {
        expect(runoff.dateCitation.citation).toBe('O.C.G.A. § 21-2-501(a)(1)');
      }
    }
  });

  it('a runoff takes no filing', () => {
    const contests = rules.contests({ office: office(CLAYTON_SHERIFF, 'runoff'), year: 2024 });
    for (const contest of contests.filter((c) => c.kind.endsWith('_runoff'))) {
      expect(
        rules.filingTracks({ office: office(CLAYTON_SHERIFF, 'runoff'), contest }),
        contest.date,
      ).toEqual([]);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of GA_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/12:00 Noon/);
          }
        }
      }
    }
    const writeIn = trackOf(
      CLAYTON_SHERIFF,
      { date: '2024-11-05', kind: 'general', party: null },
      'write_in',
    );
    expect(writeIn.closesTime).toBeNull();
    expect(writeIn.closesOn.value).toBe('2024-09-03');
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(gaCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(CLAYTON_SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(CLAYTON_SHERIFF, 'other'), schedule: 'ga_other' };
    expect(() =>
      gaCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(CLAYTON_SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(CLAYTON_SHERIFF, 'cert'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('a consolidated law enforcement county elects its officers without party from 2028', () => {
    // Clayton County's tax commissioner (clayton-tax-commissioner, on ga_county_clec). Through 2027
    // the partisan cycle; from 2028 21-2-140(d): with the general primary, no prior primary. Worked
    // by hand: November 7, 2028; 168 days before it, Tuesday May 23, 2028; the runoff 28 days later.
    const clec: OfficeRef = {
      ...office(CLAYTON_SHERIFF, 'clec'),
      templateKey: 'clayton-tax-commissioner',
      officeTypeId: 'county-treasurer',
      schedule: GA_COUNTY_CLEC,
      trackSet: GA_COUNTY_CLEC,
    };
    expect(refs(rules.contests({ office: clec, year: 2026 }))).toEqual([
      { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      { date: '2026-05-19', kind: 'primary', party: 'republican' },
      { date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' },
      { date: '2026-06-16', kind: 'primary_runoff', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-12-01', kind: 'general_runoff', party: null },
    ]);
    const contests2028 = rules.contests({ office: clec, year: 2028 });
    expect(refs(contests2028)).toEqual([
      { date: '2028-05-23', kind: 'general', party: null },
      { date: '2028-06-20', kind: 'general_runoff', party: null },
    ]);
    expect(contests2028[0]?.dateCitation.citation).toContain('21-2-140(d)');
    expect(contests2028[0]?.dateCitation.validFrom).toBe('2028-01-01');
    // The eleventh week before Tuesday May 23, 2028: Monday March 6 to noon Friday March 10; the
    // write-in notice seven days after qualifying closes, Friday March 17 (21-2-133(a)).
    const tracks = rules.filingTracks({
      office: clec,
      contest: { date: '2028-05-23', kind: 'general', party: null },
    });
    expect(
      tracks.map((t) => [
        t.track,
        t.opensOn?.value ?? null,
        t.closesOn.value,
        t.closesTime?.value ?? null,
      ]),
    ).toEqual([
      ['nonpartisan', '2028-03-06', '2028-03-10', '12:00'],
      ['write_in', '2028-01-01', '2028-03-17', null],
    ]);
    expect(tracks[0]?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(tracks[0]?.alternatives).toMatchObject([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: {
          value: { kind: 'percent_of_registered', percent: 1 },
          citation: { citation: 'O.C.G.A. § 21-2-132(h)(1)' },
        },
      },
    ]);
    expect(
      rules.filingTracks({
        office: clec,
        contest: { date: '2028-06-20', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
    // An office of the partisan cycle in the same county keeps its party primary in 2028.
    expect(
      refs(rules.contests({ office: office(CLAYTON_SHERIFF, 'sheriff'), year: 2028 }))[0],
    ).toEqual({
      date: '2028-05-23',
      kind: 'primary',
      party: 'democratic',
    });
  });

  it('run plan for a nonpartisan filer from 2028', () => {
    expect(rules.runPlan('county-treasurer', 'nonpartisan', '2027-12-31')).toBeNull();
    const template = rules.runPlan('county-treasurer', 'nonpartisan', '2028-01-15');
    if (template === null) {
      throw new Error('no nonpartisan run plan for a tax commissioner');
    }
    expect(template.validFrom).toBe('2028-01-01');
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    assertRunPlanTemplate(template, 'GA');
  });
});
