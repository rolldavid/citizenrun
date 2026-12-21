import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NH_COUNTIES_FIXTURES,
  NH_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/nh/counties/index.ts';
import {
  COMMISSIONERS,
  COOS_SHERIFF,
  COUNTY_OFFICES,
  REGISTER_OF_DEEDS,
  ROCKINGHAM_SHERIFF,
  SHERIFF,
  rotatingDistrict,
} from '../../__fixtures__/nh/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nh/counties/offices.ts';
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
  NH_COUNTY_BIENNIAL,
  NH_COUNTY_COMMISSION,
  NH_COUNTY_FOUR_YEAR,
  NH_COUNTY_PARTISAN,
  NH_COUNTY_RUN_PLAN_TYPES,
  nhCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('NH', nhCountiesPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_county_partisan.party_primary',
    trackSet: NH_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The filing period runs from the first Wednesday in June (June 1 to 7) to the Friday of the following week (June 10 to 16), and from 2028 from the first Friday in March (March 1 to 7) to the next Friday (March 8 to 14); no federal legal public holiday and no New Hampshire legal holiday (RSA 288:1) falls on a Wednesday or Friday in those ranges.',
    },
  },
  {
    id: 'nh.nh_county_partisan.independent',
    trackSet: NH_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The declarations of intent share the party filing period (a Wednesday June 1 to 7 to a Friday June 10 to 16; from 2028 Fridays March 1 to 14), and the nomination papers are due on the Wednesday five weeks before the September primary (August 5 to 11) or, from 2028, the Friday five weeks before the June primary (May 7 to 13); no federal or New Hampshire legal holiday falls on a Wednesday or Friday in those ranges (Labor Day is a Monday).',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NH',
  rules,
  fixtures: NH_COUNTIES_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nh.gov'],
  partisanOfficeTypes: [...new Set(COUNTY_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('NH', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

function electedYears(fixture: FixtureOffice): number[] {
  return [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

const PRIMARY_2026: ContestRef = { date: '2026-09-08', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('New Hampshire counties family rules', () => {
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

  it('no case needs the state test', () => {
    expect(NH_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's nh.counties test checks that the fragment names each id.
    expect(nhCountiesPart.family).toBe('counties');
    expect(nhCountiesPart.schedules).toEqual([
      NH_COUNTY_BIENNIAL,
      NH_COUNTY_FOUR_YEAR,
      NH_COUNTY_COMMISSION,
    ]);
    expect(nhCountiesPart.trackSets).toEqual([NH_COUNTY_PARTISAN]);
    for (const id of [...nhCountiesPart.schedules, ...nhCountiesPart.trackSets]) {
      expect(id.startsWith('nh_county_'), id).toBe(true);
    }
    expect(nhCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixture of NH_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(kinds, fixtureCase.id).toHaveLength(1);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(nhCountiesPart.runPlanOfficeTypes).toEqual(NH_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of NH_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'NH');
        }).not.toThrow();
      }
      for (const track of [null, 'nonpartisan', 'write_in', 'incumbent'] as const) {
        expect(rules.runPlan(officeTypeId, track, '2026-06-01')).toBeNull();
      }
    }
    expect(rules.runPlan('county-executive', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    const party = rules.runPlan('sheriff', 'party_primary', '2026-06-01');
    const independent = rules.runPlan('district-attorney', 'independent', '2026-06-01');
    expect(party?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      // The primary petitions go in with the declaration (RSA 655:19-c, III).
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(independent?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const noteOf = (id: string, template: typeof party) =>
      template?.steps.find((s) => s.id === id)?.note?.ruleCitation;
    expect(noteOf('collect_signatures', party)).toBe('RSA 655:19-c, III');
    expect(noteOf('prepare_declaration', party)).toBe('RSA 655:14');
    expect(noteOf('prepare_declaration', independent)).toBe('RSA 655:43, II');
    expect(noteOf('collect_signatures', independent)).toBe('RSA 655:40');
  });

  it('the June filing period', () => {
    // The 2026 calendar: June 3 - 12, declarations at 5:00 p.m. on the last day; the nomination
    // papers on September 2.
    const primary = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect([
      primary.opensOn?.value,
      primary.closesOn.value,
      primary.closesTime?.value,
      primary.petitionDue,
      primary.withdrawalDeadline?.value,
    ]).toEqual(['2026-06-03', '2026-06-12', '17:00', null, '2026-06-12']);
    expect(primary.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(primary.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 50 }],
    ]);
    expect(primary.whereToFile?.value).toBe('the Secretary of State');
    expect(primary.closesOn.citation.citation).toBe('RSA 655:14; RSA 652:18, II');
    const independent = trackOf(SHERIFF, GENERAL_2026, 'independent');
    expect([
      independent.opensOn?.value,
      independent.closesOn.value,
      independent.petitionDue?.value,
    ]).toEqual(['2026-06-03', '2026-06-12', '2026-08-05']);
    expect(independent.petitionDue?.citation.citation).toContain('655:41');
    expect(independent.whereToFile?.value).toContain('2026-08-05');
    expect(independent.whereToFile?.value).toContain('2026-09-02');
    expect(independent.whereToFile?.citation.citation).toContain('655:43');
    expect(independent.withdrawalDeadline?.value).toBe('2026-09-02');
    expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 150 });
    expect(independent.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(independent.alternatives).toEqual([]);
  });

  it('the March filing period from 2028', () => {
    // RSA 653:8 and 655:14 as amended by Laws of 2026, chapter 44, effective January 1, 2028: the
    // primary on the second Tuesday in June, the period from the first Friday in March to the
    // Friday of the following week.
    expect(refs(rules.contests({ office: office(SHERIFF, 'c28'), year: 2028 }))).toEqual([
      { date: '2028-06-13', kind: 'primary', party: 'democratic' },
      { date: '2028-06-13', kind: 'primary', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    const primary = trackOf(
      SHERIFF,
      { date: '2028-06-13', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([primary.opensOn?.value, primary.closesOn.value]).toEqual(['2028-03-03', '2028-03-10']);
    expect(primary.opensOn?.citation.validFrom).toBe('2028-01-01');
    const independent = trackOf(
      SHERIFF,
      { date: '2028-11-07', kind: 'general', party: null },
      'independent',
    );
    expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
      '2028-03-03',
      '2028-03-10',
    ]);
    expect(independent.petitionDue?.value).toBe('2028-05-12');
    expect(independent.petitionDue?.citation.validFrom).toBe('2028-01-01');
    expect(independent.whereToFile?.value).toContain('2028-06-09');
    expect(independent.withdrawalDeadline?.value).toBe('2028-06-09');
  });

  it('everything county-level every two years', () => {
    for (const fixture of COUNTY_OFFICES) {
      expect(electedYears(fixture), fixture.templateKey).toEqual([
        2022, 2024, 2026, 2028, 2030, 2032,
      ]);
    }
    const contests = rules.contests({ office: office(SHERIFF, 'c'), year: 2026 });
    expect(refs(contests)).toEqual([
      { date: '2026-09-08', kind: 'primary', party: 'democratic' },
      { date: '2026-09-08', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('RSA 653:8');
    expect(contests.at(-1)?.dateCitation.citation).toBe('RSA 653:7');
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(rules.contests({ office: office(SHERIFF, 'odd'), year: 2025 })).toEqual([]);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
  });

  it('Rockingham and Coos officers serve four years', () => {
    // RSA 653:1, V: Rockingham from the 2022 election, Coos from the 2024 election.
    expect(electedYears(ROCKINGHAM_SHERIFF)).toEqual([2022, 2026, 2030]);
    expect(electedYears(COOS_SHERIFF)).toEqual([2022, 2024, 2028, 2032]);
    // A county the section does not name gets no four-year contest.
    expect(electedYears({ ...COOS_SHERIFF, countyGeoid: '33011' })).toEqual([]);
  });

  it('commissioners rotate their four-year terms', () => {
    // RSA 653:1, VI: the districts elected at each general election, worked by hand from each
    // county's base election and rotation. 2026 agrees with the Secretary of State's 2026
    // candidate list in every county but Carroll, whose list also has district 1 (an election for
    // an unexpired term, which the rotation does not give).
    const byYear = (county: string, geoid: string) =>
      Object.fromEntries(
        [2022, 2024, 2026, 2028].map((year) => [
          year,
          [1, 2, 3].filter(
            (district) =>
              rules.contests({
                office: office(rotatingDistrict(county, district, geoid), 'r'),
                year,
              }).length > 0,
          ),
        ]),
      );
    expect(byYear('belknap', '33001')).toEqual({
      2022: [2, 3],
      2024: [1, 3],
      2026: [1, 2],
      2028: [2, 3],
    });
    expect(byYear('carroll', '33003')).toEqual({
      2022: [1, 3],
      2024: [1, 2],
      2026: [2, 3],
      2028: [1, 3],
    });
    expect(byYear('cheshire', '33005')).toEqual({
      2022: [2, 3],
      2024: [1, 3],
      2026: [1, 2],
      2028: [2, 3],
    });
    expect(byYear('coos', '33007')).toEqual({
      2022: [1, 2],
      2024: [2, 3],
      2026: [1, 3],
      2028: [1, 2],
    });
    expect(byYear('grafton', '33009')).toEqual({
      2022: [1, 2, 3],
      2024: [2, 3],
      2026: [1, 3],
      2028: [1, 2],
    });
    expect(byYear('merrimack', '33013')).toEqual({
      2022: [2, 3],
      2024: [1, 3],
      2026: [1, 2],
      2028: [2, 3],
    });
    expect(byYear('rockingham', '33015')).toEqual({
      2022: [1, 2],
      2024: [2, 3],
      2026: [1, 3],
      2028: [1, 2],
    });
    expect(byYear('sullivan', '33019')).toEqual({
      2022: [2, 3],
      2024: [1, 3],
      2026: [1, 2],
      2028: [2, 3],
    });
    // Hillsborough's and Strafford's commissioners serve two years, all at every election.
    expect(electedYears(COMMISSIONERS)).toEqual([2022, 2024, 2026, 2028, 2030, 2032]);
    // A key the rotation does not name gets no contest (D-923).
    expect(electedYears(rotatingDistrict('hillsborough', 1, '33011'))).toEqual([]);
  });

  it('write-in candidates file nothing for a county office', () => {
    for (const contest of [PRIMARY_2026, GENERAL_2026]) {
      const kinds = rules
        .filingTracks({ office: office(REGISTER_OF_DEEDS, 'w'), contest })
        .map((track) => track.track);
      expect(kinds).not.toContain('write_in');
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of NH_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain(
              "before 5 o'clock in the afternoon",
            );
          }
        }
      }
    }
  });

  it('unknown ids are refused', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'nh_county_other' };
    expect(() => rules.contests({ office: other, year: 2026 })).not.toThrow();
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
    expect(() =>
      nhCountiesPart.filingTracks(
        {
          office: { ...office(SHERIFF, 'ts'), trackSet: 'nh_county_other' },
          contest: GENERAL_2026,
        },
        (year) => ({ state: 'NH', year, holidays: [] }),
      ),
    ).toThrow(RangeError);
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({ office: office(SHERIFF, 'cert'), contest: GENERAL_2026 }),
    ).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // No 2027 or 2028 date in any fixture: the published calendars stop at 2026 (D-380).
    for (const fixture of NH_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/202[78]-[01][0-9]-[0-3][0-9]/);
    }
  });
});
