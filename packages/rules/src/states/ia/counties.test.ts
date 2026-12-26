import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  IA_COUNTIES_FIXTURES,
  IA_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ia/counties/index.ts';
import {
  AUDITOR,
  COUNTY_ATTORNEY,
  COUNTY_OFFICES,
  SHERIFF,
  SUPERVISORS,
  TREASURER,
} from '../../__fixtures__/ia/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ia/counties/offices.ts';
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
  IA_COUNTY_PARTISAN,
  IA_COUNTY_RUN_PLAN_TYPES,
  IA_COUNTY_SUPERVISOR_DISTRICT,
  PETITION_REGIME,
  districtYearsCitation,
  iaCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('IA', iaCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(IA_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = IA_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_county_partisan.party_primary',
    trackSet: IA_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Iowa Code 43.11(1) counts whole days back from the primary, the first Tuesday after the first Monday in June (June 2 to 8): the 92nd day before is a Monday (March 2 to 8) and the 74th a Friday (March 20 to 26). No federal legal public holiday, and no Iowa holiday of Iowa Code 1C.1 or 4.1(34), falls in March 2 to 26.',
    },
  },
  {
    id: 'ia.ia_county_partisan.independent',
    trackSet: IA_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Iowa Code 44.4(1)(a) since 2025 Acts, ch 123: from the 92nd day before the primary, a Monday (March 2 to 8), to 5:00 p.m. on the primary day itself, a Tuesday (June 2 to 8). No federal legal public holiday, and no Iowa holiday of Iowa Code 1C.1 or 4.1(34), falls on those days.',
    },
    years: {
      newRegime: true,
      since: '2025-07-01',
      statute: PETITION_REGIME,
      fields: ['closesOn'],
      reason:
        "2025 Acts, ch 123, division VI (approved June 2, 2025; in force July 1, 2025 by Iowa Code 3.7(1)) moved the petition candidates' last filing day to the primary day; its first county contests are those of the 2026 general, fixtured from Cedar County's 2026 notice.",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IA',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['dmcountyelections.iowa.gov', 'cedarcounty.iowa.gov', 'legis.iowa.gov'],
  partisanOfficeTypes: [...IA_COUNTY_RUN_PLAN_TYPES],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('IA', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

function allCases() {
  return IA_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

function district(templateKey: string): FixtureOffice {
  return {
    ...SUPERVISORS,
    templateKey,
    schedule: IA_COUNTY_SUPERVISOR_DISTRICT,
    termYears: 4,
  };
}

function electedYears(fixture: FixtureOffice): number[] {
  return [2022, 2024, 2026, 2028, 2030, 2032, 2034].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

describe('Iowa counties family rules', () => {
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
    expect(IA_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(iaCountiesPart.family).toBe('counties');
    expect(iaCountiesPart.schedules).toEqual([IA_COUNTY_PARTISAN, IA_COUNTY_SUPERVISOR_DISTRICT]);
    expect(iaCountiesPart.trackSets).toEqual([IA_COUNTY_PARTISAN]);
    // The pipeline's ia.counties test checks that the fragment names each id.
    for (const id of [...iaCountiesPart.schedules, ...iaCountiesPart.trackSets]) {
      expect(id.startsWith('ia_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('no write-in track without a filing rule', () => {
    // No section read asks a write-in candidate for a county office to file.
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(kinds, fixtureCase.id).not.toContain('write_in');
    }
  });

  it('the 2026 primary nomination window', () => {
    const track = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect(tracksOf(SHERIFF, PRIMARY_2026).map((t) => t.track)).toEqual(['party_primary']);
    expect(track.opensOn?.value).toBe('2026-03-02');
    expect(track.closesOn.value).toBe('2026-03-20');
    expect(track.petitionDue?.value).toBe('2026-03-20');
    expect(track.withdrawalDeadline?.value).toBe('2026-03-25');
    expect(track.closesTime?.value).toBe('17:00');
    expect(track.closesOn.citation.citation).toBe('Iowa Code § 43.11(1)');
    expect(track.closesOn.citation.quote).toContain('seventy-fourth day before');
    expect(track.withdrawalDeadline?.citation.citation).toBe('Iowa Code § 43.16(2)(b)');
  });

  it('cites no candidate filing fee on each current county route without backdating', () => {
    expect(trackOf(TREASURER, PRIMARY_2026, 'party_primary').fee).toBeNull();
    expect(trackOf(TREASURER, GENERAL_2026, 'independent').fee).toBeNull();
    for (const [contest, track] of [
      [{ ...PRIMARY_2026, date: '2028-06-06' }, 'party_primary'],
      [{ ...GENERAL_2026, date: '2028-11-07' }, 'independent'],
    ] as const) {
      const current = trackOf(AUDITOR, contest, track);
      expect(current.fee?.value).toEqual({ kind: 'none' });
      expect(current.petitionDue).toEqual(current.closesOn);
      expect(current.alternatives).toEqual([]);
    }
  });

  it('county offices file with the county auditor', () => {
    // 43.11(1) and 44.4(1)(a) send county papers to the county commissioner, who is the county
    // auditor (47.2(1)); state offices file with the state commissioner (the statewide family's).
    for (const fixture of COUNTY_OFFICES) {
      expect(trackOf(fixture, PRIMARY_2026, 'party_primary').whereToFile?.value).toBe(
        'the county auditor, the county commissioner of elections',
      );
      expect(trackOf(fixture, GENERAL_2026, 'independent').whereToFile?.citation.citation).toBe(
        'Iowa Code § 47.2(1)',
      );
    }
  });

  it('an independent files a petition for the general', () => {
    const track = trackOf(TREASURER, GENERAL_2026, 'independent');
    expect(tracksOf(TREASURER, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-03-02',
      '2026-06-02',
      '17:00',
    ]);
    expect(track.withdrawalDeadline?.value).toBe('2026-08-21');
    expect(track.closesOn.citation.citation).toBe('Iowa Code § 44.4(1)(a)');
    expect(track.closesOn.citation.validFrom).toBe('2025-07-01');
    // Before 2025 Acts, ch 123 no petition track is given (the 2024 publications and the Code
    // then in force disagree).
    expect(tracksOf(TREASURER, GENERAL_2024)).toEqual([]);
  });

  it('signatures: 45.1(6) by county population for countywide offices', () => {
    const at = (population: number | null, fixture: FixtureOffice = SHERIFF) =>
      rules.filingTracks({
        office: { ...office(fixture, 'sig'), population },
        contest: PRIMARY_2026,
      })[0]?.signatures;
    expect(at(15_000)?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(at(15_001)?.value).toEqual({ kind: 'fixed', count: 75 });
    expect(at(49_999)?.value).toEqual({ kind: 'fixed', count: 75 });
    expect(at(50_000)?.value).toEqual({ kind: 'fixed', count: 100 });
    expect(at(50_000)?.citation.citation).toBe('Iowa Code § 45.1(6)(c)');
    expect(at(null)).toBeNull();
    // A board whose plan no source gives may sign by county or by district: not known yet.
    expect(at(50_000, SUPERVISORS)).toBeNull();
    // 2022's papers were filed while 2022 Acts, ch 1004 changed the count.
    const primary2022: ContestRef = { date: '2022-06-07', kind: 'primary', party: 'democratic' };
    expect(
      rules.filingTracks({
        office: { ...office(AUDITOR, 'sig'), population: 80_000 },
        contest: primary2022,
      })[0]?.signatures,
    ).toBeNull();
  });

  it('every even year has each party primary and the general; odd years none', () => {
    expect(electedYears(SHERIFF)).toEqual([2022, 2024, 2026, 2028, 2030, 2032, 2034]);
    expect(rules.contests({ office: office(SHERIFF, 'odd'), year: 2027 })).toEqual([]);
    const parties = (year: number) =>
      rules
        .contests({ office: office(COUNTY_ATTORNEY, 'parties'), year })
        .map((c) => [c.date, c.kind, c.party]);
    expect(parties(2024)).toEqual([
      ['2024-06-04', 'primary', 'democratic'],
      ['2024-06-04', 'primary', 'libertarian'],
      ['2024-06-04', 'primary', 'republican'],
      ['2024-11-05', 'general', null],
    ]);
    expect(parties(2030)).toEqual([
      ['2030-06-04', 'primary', 'democratic'],
      ['2030-06-04', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    const contests = rules.contests({ office: office(SHERIFF, 'cite'), year: 2026 });
    expect(contests[0]?.dateCitation.citation).toBe('Iowa Code § 43.7');
    expect(contests.at(-1)?.dateCitation.citation).toBe('Iowa Code § 39.1');
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
  });

  it('supervisor districts are elected in the years their county publishes', () => {
    // Johnson County: every district in 2026, then districts 2 to 4 from 2028 and 1 and 5 from 2030.
    expect(electedYears(district('johnson-supervisor-district-2'))).toEqual([2026, 2028, 2032]);
    expect(electedYears(district('johnson-supervisor-district-5'))).toEqual([2026, 2030, 2034]);
    // Black Hawk County: districts 2 and 3 from 2028; 1, 4 and 5 from 2030.
    expect(electedYears(district('black-hawk-supervisor-district-3'))).toEqual([2026, 2028, 2032]);
    expect(electedYears(district('black-hawk-supervisor-district-4'))).toEqual([2026, 2030, 2034]);
    expect(districtYearsCitation('black-hawk-supervisor-district-4')?.sourceUrl).toContain(
      'blackhawkcountyelections.iowa.gov',
    );
    // Story County: every district in 2026, then district 1 on the presidential cycle (2028) and
    // districts 2 and 3 on the gubernatorial cycle (2030).
    expect(electedYears(district('story-supervisor-district-1'))).toEqual([2026, 2028, 2032]);
    expect(electedYears(district('story-supervisor-district-2'))).toEqual([2026, 2030, 2034]);
    expect(electedYears(district('story-supervisor-district-3'))).toEqual([2026, 2030, 2034]);
    expect(districtYearsCitation('story-supervisor-district-3')?.sourceUrl).toContain(
      'storycountyiowa.gov',
    );
    // Polk County's districts: no source read gives each district's year (D-923), unless derived.
    expect(electedYears(district('polk-board-of-supervisors'))).toEqual([]);
    expect(districtYearsCitation('polk-board-of-supervisors')).toBeNull();
    const derivedDistrict: OfficeRef = {
      ...office(district('plan-3-supervisors-3'), 'derived'),
      derivedCycle: {
        first: 2024,
        every: 4,
        citation: {
          citation: 'Fixture result',
          sourceUrl: 'https://electionresults.iowa.gov/',
          quote: 'Board of Supervisors District 1',
          validFrom: '2024-11-05',
          validTo: null,
        },
      },
    };
    expect(
      [2024, 2026, 2028, 2030, 2032].filter(
        (year) => rules.contests({ office: derivedDistrict, year }).length > 0,
      ),
    ).toEqual([2024, 2028, 2032]);
  });

  it('plan-two countywide supervisor boards carry § 45.1(6) countywide signature counts', () => {
    for (const templateKey of ['plan-2-supervisors-3', 'plan-2-supervisors-5']) {
      const plan2 = { ...office(SUPERVISORS, templateKey), templateKey, population: 25_000 };
      const track = rules.filingTracks({ office: plan2, contest: PRIMARY_2026 })[0];
      expect(track?.signatures?.value, templateKey).toEqual({ kind: 'fixed', count: 75 });
    }
  });

  it('the canvass is the Tuesday after the election from 1 July 2025', () => {
    const clerk = office(AUDITOR, 'cert');
    const primary = rules.certificationDate({ office: clerk, contest: PRIMARY_2026 });
    expect(primary?.value).toBe('2026-06-09');
    expect(primary?.citation.citation).toBe('Iowa Code § 43.49(1)');
    const general = rules.certificationDate({ office: clerk, contest: GENERAL_2026 });
    expect(general?.value).toBe('2026-11-10');
    expect(general?.citation.citation).toBe('Iowa Code § 50.24(1)');
    // Until then the board met on the Monday or the Tuesday: no date.
    expect(rules.certificationDate({ office: clerk, contest: GENERAL_2024 })).toBeNull();
    // A Tuesday on Veterans Day moves to the next business day (50.24(1), 4.1(34)): 2036's general
    // is on November 4, so its canvass Tuesday is November 11.
    const general2036: ContestRef = { date: '2036-11-04', kind: 'general', party: null };
    expect(rules.certificationDate({ office: clerk, contest: general2036 })?.value).toBe(
      '2036-11-12',
    );
  });

  it('run plans pass the shared check', () => {
    expect(iaCountiesPart.runPlanOfficeTypes).toEqual(IA_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of IA_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2026-01-15', '2026-08-01']) {
        for (const track of ['party_primary', 'independent'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'IA');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
    expect(rules.runPlan('sheriff', 'independent', '2025-06-30')).toBeNull();
  });

  it('run plan for a party-primary filer and run plan for an independent filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-commission', 'party_primary', '2026-02-01');
    expect(party?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(party?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Iowa Code § 43.18(4)',
    );
    expect(party?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Iowa Code § 43.20(1)',
    );
    expect(party?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'Iowa Code § 68A.201(1)(a)',
    );
    expect(party?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'seventy-fourth day',
    );
    const independent = rules.runPlan('county-row-other', 'independent', '2026-02-01');
    expect(independent?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(independent?.validFrom).toBe('2025-07-01');
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Iowa Code § 45.1(6)',
    );
    expect(independent?.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
  });

  it('every county office type has both filers in 2026', () => {
    const types = (track: TrackKind) =>
      allCases()
        .filter((c) => c.contest.date.startsWith('2026') && c.expect.some((e) => e.track === track))
        .map((c) => c.office.officeTypeId);
    for (const fixture of COUNTY_OFFICES) {
      expect(types('party_primary')).toContain(fixture.officeTypeId);
      expect(types('independent')).toContain(fixture.officeTypeId);
    }
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of IA_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
