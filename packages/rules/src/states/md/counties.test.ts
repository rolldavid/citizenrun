import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MD_COUNTIES_FIXTURES,
  MD_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/md/counties/index.ts';
import {
  CECIL_EXECUTIVE,
  COUNCIL,
  GUBERNATORIAL_OFFICES,
  SHERIFF,
} from '../../__fixtures__/md/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/md/counties/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MD_COUNTY_CECIL_PRESIDENTIAL,
  MD_COUNTY_GUBERNATORIAL,
  MD_COUNTY_PARTISAN,
  MD_COUNTY_RUN_PLAN_TYPES,
  mdCountiesPart,
  mdSheriffPay,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('MD', mdCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(MD_COUNTIES_STATE_TEST_CASES);
const fixtures = MD_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const CERTIFICATE_NEVER_ROLLS =
  'The certificate of candidacy is due on the last Tuesday in February of a gubernatorial year (February 22 to 29) or on the 95th day before a presidential primary held on the fourth Tuesday in April, a Friday from January 17 to 24; the 2022 order set Friday, April 15 and the 2024 primary of May 14 put it on Friday, February 9. No legal holiday falls on those days, so Election Law § 1-301(b) never moves the date.';
const PETITION_NEVER_ROLLS =
  'The petition and its certificate are due on the first Monday in August (August 1 to 7); no legal holiday falls on a Monday in that range, so Election Law § 1-301(b) never moves them.';
const WRITE_IN_NEVER_ROLLS =
  'The write-in certificate is due on the seventh day before early voting begins on the second Thursday before the general: a Thursday from October 14 to 20, on which no legal holiday falls.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'md.md_county_partisan.party_primary',
    trackSet: MD_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: CERTIFICATE_NEVER_ROLLS },
  },
  {
    id: 'md.md_county_partisan.independent',
    trackSet: MD_COUNTY_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PETITION_NEVER_ROLLS },
  },
  {
    id: 'md.md_county_partisan.write_in',
    trackSet: MD_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'MD',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['elections.maryland.gov', 'mgaleg.maryland.gov'],
  partisanOfficeTypes: [...new Set(GUBERNATORIAL_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('MD', fixture, id);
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

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

describe('Maryland counties family rules', () => {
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
    expect(mdCountiesPart.family).toBe('counties');
    const ids = [...mdCountiesPart.schedules, ...mdCountiesPart.trackSets];
    expect(ids).toEqual([
      MD_COUNTY_GUBERNATORIAL,
      MD_COUNTY_CECIL_PRESIDENTIAL,
      MD_COUNTY_PARTISAN,
    ]);
    // Each is named by an entry of data/templates/md/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/md.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('md_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MD_COUNTIES_FIXTURES) {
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
    for (const officeTypeId of MD_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'MD');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    assertRunPlanTemplate(template, 'MD');
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Md. Code, Election Law § 8-202(a)(1)(i)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'Md. Code, Election Law § 5-302(c)(1)',
    );
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county commissioner');
    }
    assertRunPlanTemplate(template, 'MD');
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
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.anchor).toBe('petition_due');
    expect(signatures?.note?.ruleCitation).toBe('Md. Code, Election Law § 5-703(f)(1)');
  });

  it('the 2026 primary certificate deadline', () => {
    const track = trackOf(
      SHERIFF,
      { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([
      track.closesOn.value,
      track.closesTime?.value,
      track.withdrawalDeadline?.value,
    ]).toEqual(['2026-02-24', '21:00', '2026-03-06']);
    expect(track.closesOn.citation.citation).toBe('Md. Code, Election Law § 5-303(a)(1)');
    expect(track.closesTime?.citation.quote).toContain('9 p.m.');
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    expect(track.whereToFile?.value).toBe('the local board of elections of the county');
  });

  it('one-time dates come from their versions', () => {
    const council = office(COUNCIL, 'versions');
    const in2022 = rules.contests({ office: council, year: 2022 });
    expect(refs(in2022)).toEqual([
      { date: '2022-07-19', kind: 'primary', party: 'democratic' },
      { date: '2022-07-19', kind: 'primary', party: 'republican' },
      { date: '2022-11-08', kind: 'general', party: null },
    ]);
    expect(in2022[0]?.dateCitation.citation).toContain('Court of Appeals order');
    const in2026 = rules.contests({ office: council, year: 2026 });
    expect(in2026[0]?.date).toBe('2026-06-23');
    expect(in2026[0]?.dateCitation.citation).toBe('Md. Code, Election Law § 8-201(a)(2)(i)');
    // 2018: the last Tuesday in June, as the 2018 calendar states it.
    expect(rules.contests({ office: council, year: 2018 })[0]?.date).toBe('2018-06-26');
    const filing2022 = trackOf(
      COUNCIL,
      { date: '2022-07-19', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([filing2022.closesOn.value, filing2022.withdrawalDeadline?.value]).toEqual([
      '2022-04-15',
      '2022-04-18',
    ]);
  });

  it('presidential and gubernatorial primaries differ', () => {
    // Cecil County's executive is on the presidential cycle; the other county offices on the
    // gubernatorial one. Worked by hand: the fourth Tuesday in April 2028 is April 25, and 95 days
    // before it is Friday, January 21, 2028.
    const cecil = office(CECIL_EXECUTIVE, 'cecil');
    expect(rules.contests({ office: cecil, year: 2026 })).toEqual([]);
    expect(refs(rules.contests({ office: cecil, year: 2028 }))).toEqual([
      { date: '2028-04-25', kind: 'primary', party: 'democratic' },
      { date: '2028-04-25', kind: 'primary', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    expect(rules.contests({ office: office(SHERIFF, 'gub'), year: 2028 })).toEqual([]);
    const filing = trackOf(
      CECIL_EXECUTIVE,
      { date: '2028-04-25', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(filing.closesOn.value).toBe('2028-01-21');
    expect(filing.closesOn.citation.citation).toBe('Md. Code, Election Law § 5-303(a)(2)');
  });

  it('county offices are elected in every fourth year from 1926', () => {
    const sheriff = office(SHERIFF, 'years');
    // Worked by hand: the fourth Tuesday in June 2030 is June 25; the general is November 5.
    expect(refs(rules.contests({ office: sheriff, year: 2030 }))).toEqual([
      { date: '2030-06-25', kind: 'primary', party: 'democratic' },
      { date: '2030-06-25', kind: 'primary', party: 'republican' },
      { date: '2030-11-05', kind: 'general', party: null },
    ]);
    for (const year of [2027, 2028, 2029]) {
      expect(rules.contests({ office: sheriff, year })).toEqual([]);
    }
  });

  it('independents file by petition', () => {
    const track = trackOf(
      SHERIFF,
      { date: '2030-11-05', kind: 'general', party: null },
      'independent',
    );
    // The first Monday in August 2030 is August 5.
    expect([track.closesOn.value, track.petitionDue?.value, track.closesTime?.value]).toEqual([
      '2030-08-05',
      '2030-08-05',
      '17:00',
    ]);
    expect(track.petitionDue?.citation.citation).toBe('Md. Code, Election Law § 5-703(f)(1)');
    expect(track.signatures?.value).toEqual({ kind: 'fixed', count: 10_000 });
    expect(track.signatures?.citation.quote).toContain('the lesser of 10,000 registered voters');
  });

  it('a write-in candidate files before early voting, with no fee', () => {
    const track = trackOf(
      SHERIFF,
      { date: '2030-11-05', kind: 'general', party: null },
      'write_in',
    );
    // Early voting begins Thursday, October 24, 2030; the certificate is due October 17.
    expect([track.closesOn.value, track.closesTime?.value]).toEqual(['2030-10-17', '17:00']);
    expect(track.fee?.value).toEqual({ kind: 'none' });
    expect(
      rules
        .filingTracks({
          office: office(SHERIFF, 'primary'),
          contest: { date: '2030-06-25', kind: 'primary', party: 'democratic' },
        })
        .map((t) => t.track),
    ).toEqual(['party_primary']);
  });

  it('the withdrawal deadline moves off a holiday', () => {
    const filing = trackOf(
      CECIL_EXECUTIVE,
      { date: '2024-05-14', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(filing.withdrawalDeadline?.value).toBe('2024-02-20');
    expect(filing.withdrawalDeadline?.citation.citation).toBe('Md. Code, Election Law § 1-301(b)');
  });

  it('Baltimore City citywide county-level offices carry the $150 citywide fee', () => {
    const city: FixtureOffice = {
      ...SHERIFF,
      templateKey: 'baltimore-city-sheriff',
      countyGeoid: '24510',
    };
    const track = trackOf(
      city,
      { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 15_000 });
    expect(track.fee?.citation.citation).toBe('Md. Code, Election Law § 5-401(b)(11)');
  });

  it('sheriff pay by county', () => {
    // Courts and Judicial Proceedings § 2-324(b) and § 2-317(b), copied by hand.
    expect(mdSheriffPay('24021', 2026)?.cents).toBe(12_500_000);
    expect(mdSheriffPay('24005', 2026)?.cents).toBe(13_800_000);
    expect(mdSheriffPay('24005', 2029)?.cents).toBe(15_750_000);
    expect(mdSheriffPay('24005', 2030)).toBeNull();
    expect(mdSheriffPay('24013', 2026)?.cents).toBe(19_107_810);
    expect(mdSheriffPay('24027', 2026)).toBeNull();
    expect(mdSheriffPay('24027', 2031)?.cents).toBe(24_114_900);
    // Montgomery County's section states no amount.
    expect(mdSheriffPay('24031', 2026)).toBeNull();
    const frederick = { ...office(SHERIFF, 'pay'), countyGeoid: '24021' };
    const pay = rules.countyPay({ office: frederick, year: 2026 });
    expect(pay?.value).toEqual({ amountCents: 12_500_000, period: 'year' });
    expect(pay?.citation.citation).toBe('Md. Code, Courts and Judicial Proceedings § 2-324(b)');
    // Only the sheriff's pay is computed.
    expect(
      rules.countyPay({ office: { ...office(COUNCIL, 'pay'), countyGeoid: '24021' }, year: 2026 }),
    ).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'md_other' };
    expect(() =>
      mdCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2017 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(SHERIFF, 'cert'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});
