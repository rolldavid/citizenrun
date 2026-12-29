import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AL_COUNTIES_FIXTURES,
  AL_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/al/counties/index.ts';
import {
  COMMISSION,
  DA_13,
  FRAGMENT_OFFICES,
  SHERIFF,
  TAX_COLLECTOR,
} from '../../__fixtures__/al/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/al/counties/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AL_COUNTY_CIRCUIT,
  AL_COUNTY_PARTISAN,
  AL_COUNTY_PRESIDENTIAL_QUADRENNIAL,
  AL_COUNTY_RUN_PLAN_TYPES,
  alCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('AL', alCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(AL_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = AL_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('AL', fixture, id);
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${fixture.templateKey} on ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

// The statute that fixes the declaration's day, as the module cites it (the 2026 calendar's words).
const DECLARATION_STATUTE = trackOf(SHERIFF, PRIMARY_2026, 'party_primary').closesOn.citation;

const DECLARATION_FALLS =
  'The declaration is due by 5 p.m. 116 days before the primary (17-13-5(a)), always a Friday; the 2024 calendar keeps it on Friday, November 10, 2023, the Veterans Day state holiday it lists, so no weekend or holiday rule moves it.';
const PETITION_NEVER_ROLLS =
  "The independent's petition is due on the day of the primary (17-9-3(a)(3)): the first Tuesday in March in a presidential year (March 1 to 7), else the fourth Tuesday in May (to 2024) or the Tuesday before Memorial Day (May 19 to 25); no legal holiday of the federal list falls on those Tuesdays.";

function declarations(trackSet: string, name: string): RuleDeclaration[] {
  return [
    {
      id: `al.${name}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: {
        fallsWhereItFalls: true,
        fields: ['closesOn'],
        on: { daysBeforeContest: 116 },
        statute: DECLARATION_STATUTE,
        reason: DECLARATION_FALLS,
      },
    },
    {
      id: `al.${name}.independent`,
      trackSet,
      track: 'independent',
      rolled: { never: true, fields: ['closesOn'], reason: PETITION_NEVER_ROLLS },
    },
  ];
}

const declaredRules: readonly RuleDeclaration[] = [
  ...declarations(AL_COUNTY_PARTISAN, AL_COUNTY_PARTISAN),
  ...declarations(AL_COUNTY_CIRCUIT, AL_COUNTY_CIRCUIT),
];

const suite: StateSuiteInput = {
  state: 'AL',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.alabama.gov', 'alison.legislature.state.al.us'],
  partisanOfficeTypes: [...new Set(FRAGMENT_OFFICES.map((o) => o.officeTypeId))],
  partyPrimaryExempt: false,
};

describe('Alabama counties family rules', () => {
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

  it('every type of the fragment has both filers in every fixture year', () => {
    expect(suite.partisanOfficeTypes).toEqual([
      'county-commission',
      'sheriff',
      'district-attorney',
      'county-assessor',
      'county-treasurer',
      'county-row-other',
    ]);
    for (const fixture of AL_COUNTIES_FIXTURES) {
      expect(fixture.cases).toHaveLength(FRAGMENT_OFFICES.length * 2);
    }
  });

  it('ids carry the family prefix', () => {
    expect(alCountiesPart.family).toBe('counties');
    expect(alCountiesPart.schedules).toEqual([
      AL_COUNTY_PARTISAN,
      AL_COUNTY_PRESIDENTIAL_QUADRENNIAL,
    ]);
    expect(alCountiesPart.trackSets).toEqual([AL_COUNTY_PARTISAN, AL_COUNTY_CIRCUIT]);
    // Each id is named by an entry of data/templates/al/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/al.counties.test.ts) checks it, since this package reads no file.
    for (const id of [...alCountiesPart.schedules, ...alCountiesPart.trackSets]) {
      expect(id.startsWith('al_county_'), id).toBe(true);
    }
  });

  it('presidential quadrennial schedule elects constables only in presidential years', () => {
    const constable: OfficeRef = {
      ...office(SHERIFF, 'constable'),
      templateKey: 'mobile-constables',
      officeTypeId: 'county-row-other',
      schedule: AL_COUNTY_PRESIDENTIAL_QUADRENNIAL,
    };
    expect(rules.contests({ office: constable, year: 2024 }).map((c) => c.date)).toEqual([
      '2024-03-05',
      '2024-03-05',
      '2024-04-16',
      '2024-04-16',
      '2024-11-05',
    ]);
    expect(rules.contests({ office: constable, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: constable, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-03-07',
      '2028-03-07',
      '2028-04-04',
      '2028-04-04',
      '2028-11-07',
    ]);
    expect(rules.contests({ office: constable, year: 2030 })).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of AL_COUNTIES_FIXTURES) {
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
    expect([...AL_COUNTY_RUN_PLAN_TYPES]).toEqual([
      'county-commission',
      'sheriff',
      'district-attorney',
      'county-assessor',
      'county-treasurer',
      'county-row-other',
    ]);
    for (const officeTypeId of AL_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'AL');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toContain(
      '§ 17-13-5(a)',
    );
    assertRunPlanTemplate(template, 'AL');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    // The petition is the filing: its step is anchored to the track's close, with the rule quoted.
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toContain('§ 17-9-3(a)(3)');
    expect(signatures?.note?.quote).toContain('on the day of the primary election');
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    assertRunPlanTemplate(template, 'AL');
  });

  it('the presidential-year primary date', () => {
    // Dates hand-copied from the 2024 and 2026 fixtures: the first Tuesday in March in 2024 with
    // its runoff on April 16; the Tuesday before Memorial Day in 2026, its runoff four weeks later.
    const sheriff = office(SHERIFF, 'years');
    const dates = (year: number) =>
      rules.contests({ office: sheriff, year }).map((c) => [c.date, c.kind, c.party]);
    expect(dates(2024)).toEqual([
      ['2024-03-05', 'primary', 'democratic'],
      ['2024-03-05', 'primary', 'republican'],
      ['2024-04-16', 'primary_runoff', 'democratic'],
      ['2024-04-16', 'primary_runoff', 'republican'],
      ['2024-11-05', 'general', null],
    ]);
    expect(dates(2026)[0]).toEqual(['2026-05-19', 'primary', 'democratic']);
    // Worked by hand from 17-13-3(b) as 2025 HB258 left it: the first Tuesday in March 2028, March
    // 7; the runoff the fourth Tuesday after it, April 4; the general November 7, as the Secretary
    // of State's election cycle calendar lists them.
    expect(dates(2028)).toEqual([
      ['2028-03-07', 'primary', 'democratic'],
      ['2028-03-07', 'primary', 'republican'],
      ['2028-04-04', 'primary_runoff', 'democratic'],
      ['2028-04-04', 'primary_runoff', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // Worked by hand from 17-13-3(a) as 2025 HB258 left it: Memorial Day 2030 is Monday May 27, so
    // the primary is Tuesday May 21 and the runoff June 18. (The election cycle calendar lists
    // 5/28/2030, the fourth Tuesday in May of the text before 2025; its 2026 and 2034 dates agree
    // with the 2025 text.)
    expect(dates(2030).slice(0, 3)).toEqual([
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-06-18', 'primary_runoff', 'democratic'],
    ]);
    expect(rules.contests({ office: sheriff, year: 2027 })).toEqual([]);
  });

  it('a runoff follows the primary', () => {
    const contests = rules.contests({ office: office(SHERIFF, 'runoff'), year: 2026 });
    const runoffs = contests.filter((c) => c.kind === 'primary_runoff');
    expect(runoffs.map((c) => [c.date, c.party])).toEqual([
      ['2026-06-16', 'democratic'],
      ['2026-06-16', 'republican'],
    ]);
    for (const runoff of runoffs) {
      expect(runoff.dateCitation.citation).toContain('17-13-3(a)');
      expect(runoff.dateCitation.quote).toContain('fourth Tuesday following the primary election');
      // A runoff takes no filing.
      expect(
        rules.filingTracks({
          office: office(SHERIFF, 'runoff'),
          contest: { date: runoff.date, kind: runoff.kind, party: runoff.party },
        }),
      ).toEqual([]);
    }
  });

  it('qualifying is with the party', () => {
    const county = trackOf(COMMISSION, PRIMARY_2026, 'party_primary');
    expect([county.closesOn.value, county.closesTime?.value, county.whereToFile?.value]).toEqual([
      '2026-01-23',
      '17:00',
      'The county party chairman',
    ]);
    expect(county.whereToFile?.citation.quote).toContain(
      'county party chairman (if seeking county office)',
    );
    const independent = trackOf(COMMISSION, GENERAL_2026, 'independent');
    expect([
      independent.closesOn.value,
      independent.closesTime?.value,
      independent.whereToFile?.value,
    ]).toEqual(['2026-05-19', '17:00', 'The judge of probate of the county']);
    expect(independent.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 3,
      base: 'last_governor',
    });
    expect(independent.fee?.value).toEqual({ kind: 'none' });
  });

  it('a district attorney files with the state party chairman and the Secretary of State', () => {
    const declaration = trackOf(DA_13, PRIMARY_2026, 'party_primary');
    expect([declaration.closesOn.value, declaration.whereToFile?.value]).toEqual([
      '2026-01-23',
      'The state party chairman',
    ]);
    expect(declaration.whereToFile?.citation.quote).toContain(
      'state party chairman (if seeking federal, state, circuit, district, or legislative office)',
    );
    const independent = trackOf(DA_13, GENERAL_2026, 'independent');
    expect([independent.closesOn.value, independent.whereToFile?.value]).toEqual([
      '2026-05-19',
      'The Secretary of State',
    ]);
    expect(independent.whereToFile?.citation.quote).toContain(
      'with Secretary of State for other offices',
    );
    // The circuit's result is declared by the state, by a section not read.
    expect(
      rules.certificationDate({ office: office(DA_13, 'cert'), contest: GENERAL_2026 }),
    ).toBeNull();
  });

  it('the qualifying fee is the party’s: no fee is computed', () => {
    // 17-13-5(a) sets the declaration and its day; no section read sets the fee, which each party
    // fixes, so the fee is null (P6 item 6).
    expect(trackOf(SHERIFF, PRIMARY_2026, 'party_primary').fee).toBeNull();
    expect(trackOf(TAX_COLLECTOR, PRIMARY_2026, 'party_primary').fee).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of AL_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('17:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/5 PM/);
          expect(fixtureCase.quote, fixtureCase.id).toMatch(/5 ?PM/);
        }
      }
    }
  });

  it('the county canvass declares the general election second Friday after it', () => {
    // From the 2022 and 2026 calendars: Friday, November 18, 2022 and Friday, November 13, 2026.
    for (const [general, declared] of [
      ['2022-11-08', '2022-11-18'],
      ['2026-11-03', '2026-11-13'],
    ] as const) {
      const out = rules.certificationDate({
        office: office(SHERIFF, 'cert'),
        contest: { date: general, kind: 'general', party: null },
      });
      expect(out?.value).toBe(declared);
      expect(out?.citation.citation).toContain('17-12-15');
    }
    expect(
      rules.certificationDate({ office: office(SHERIFF, 'cert'), contest: PRIMARY_2026 }),
    ).toBeNull();
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(alCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'al_other' };
    expect(() =>
      alCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    const otherTrack = { ...office(SHERIFF, 'other'), trackSet: 'al_other' };
    expect(() =>
      alCountiesPart.filingTracks({ office: otherTrack, contest: PRIMARY_2026 }, (year) =>
        rules.holidays(year),
      ),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
  });
});
