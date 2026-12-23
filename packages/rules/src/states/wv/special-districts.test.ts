// West Virginia's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 3-5-1, 3-5-7, 3-6-4a and 19-21A-6.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WV_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/wv/special-districts/index.ts';
import {
  CABELL_SUPERVISORS,
  PARK_COMMISSIONERS_2024,
} from '../../__fixtures__/wv/special-districts/offices.ts';
import { SATURDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WV_DISTRICT_NONPARTISAN,
  WV_DISTRICT_PRIMARY_DAY,
  wvSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('WV', wvSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wv.wv_district_nonpartisan.nonpartisan',
    trackSet: WV_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn'],
      reason:
        '3-5-7(c) opens the filing period on the second Monday in January, a day from January 8 to 14, on which no legal holiday of 2-2-1 or of the federal list can fall (New Year falls on January 1 or is observed January 2; Martin Luther King Day is the third Monday). The period closes on the last Saturday in January, a Saturday the section names, with the hours of that final day; the 2022, 2024 and 2026 calendars print it unmoved on January 29, 27 and 31.',
    },
  },
  {
    id: 'wv.wv_district_nonpartisan.write_in',
    trackSet: WV_DISTRICT_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        '3-6-4a(c)(1) fixes the write-in certificate on the forty-ninth day before the primary, which 3-5-1 holds on the second Tuesday in May (May 8 to 14), so the day is a Tuesday from March 20 to 26, when no legal holiday of 2-2-1 or of the federal list falls.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WV',
  rules,
  fixtures: WV_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.wv.gov', 'code.wvlegislature.gov', 'www.wvlegislature.gov'],
  // Both boards are elected on the nonpartisan ballot (19-21A-6(a); 1925 Acts ch. 26, § 2(b)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const SUPERVISORS: OfficeRef = fixtureOffice('WV', CABELL_SUPERVISORS, 'hand');
const PARK: OfficeRef = fixtureOffice('WV', PARK_COMMISSIONERS_2024, 'hand');

function tracksOf(office: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office, contest });
}

describe('WV special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...wvSpecialDistrictsPart.schedules, ...wvSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([WV_DISTRICT_PRIMARY_DAY, WV_DISTRICT_NONPARTISAN]);
    for (const id of ids) {
      expect(id.startsWith('wv_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of WV_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksOf(
          fixtureOffice('WV', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        ).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('supervisors are elected on primary day', () => {
    // 3-5-1: the second Tuesday in May of each even year; 19-21A-6(b): terms begin July 1 next
    // following the primary at which they were elected. One general contest, no later one.
    expect(rules.contests({ office: SUPERVISORS, year: 2024 })).toMatchObject([
      { date: '2024-05-14', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: SUPERVISORS, year: 2026 })).toMatchObject([
      { date: '2026-05-12', kind: 'general', party: null, electsOutright: false },
    ]);
    // 2028: May 2 is the first Tuesday, so the primary is May 9; 2030: May 14.
    expect(rules.contests({ office: SUPERVISORS, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-05-09',
    ]);
    expect(rules.contests({ office: SUPERVISORS, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-05-14',
    ]);
    expect(weekdayOf('2030-05-14')).toBe(TUESDAY);
    expect(rules.contests({ office: SUPERVISORS, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: SUPERVISORS, year: 2028 })[0]?.dateCitation.citation).toBe(
      'W. Va. Code § 3-5-1',
    );
  });

  it('the park district is elected on primary day from its 2022 act', () => {
    // The act took effect on 14 February 2022; the 2022 primary was May 10.
    const [contest] = rules.contests({ office: PARK, year: 2022 });
    expect(contest).toMatchObject({ date: '2022-05-10', kind: 'general', party: null });
    expect(contest?.dateCitation.quote).toContain('nonpartisan primary election');
    expect(contest?.dateCitation.validFrom).toBe('2022-02-14');
    expect(rules.contests({ office: PARK, year: 2020 })).toEqual([]);
  });

  it('the 2028 filing period and write-in day, worked from the statute', () => {
    // 2028: the second Monday in January is the 10th, the last Saturday the 29th; the write-in
    // certificate is due 49 days before Tuesday 9 May, Tuesday 21 March.
    const contest: ContestRef = { date: '2028-05-09', kind: 'general', party: null };
    const [nonpartisan, writeIn] = tracksOf(SUPERVISORS, contest);
    expect(nonpartisan?.opensOn?.value).toBe('2028-01-10');
    expect(nonpartisan?.closesOn.value).toBe('2028-01-29');
    expect(weekdayOf('2028-01-29')).toBe(SATURDAY);
    expect(writeIn?.closesOn.value).toBe('2028-03-21');
    expect(writeIn?.whereToFile?.value).toBe('the clerk of the county commission');
    expect(writeIn?.whereToFile?.citation.citation).toContain('3-5-7(b)(2)');
    expect(writeIn?.whereToFile?.citation.citation).toContain('3-6-4a(b)');
    expect(tracksOf(PARK, contest)[1]?.whereToFile).toBeNull();
    expect(writeIn?.closesOn.citation.citation).toBe('W. Va. Code § 3-6-4a(c)(1)');
  });

  it('the fee, filing officer and citations of the certificate of announcement', () => {
    const contest: ContestRef = { date: '2026-05-12', kind: 'general', party: null };
    const [supervisor, writeIn] = tracksOf(SUPERVISORS, contest);
    expect(supervisor?.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(supervisor?.fee?.citation.quote).toContain(
      'any other county office shall pay a fee of $10',
    );
    expect(supervisor?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 40 }],
    ]);
    expect(supervisor?.alternatives[0]?.signatures.citation.citation).toBe('W. Va. Code § 3-5-8a');
    expect(supervisor?.withdrawalDeadline?.value).toBe('2026-02-17');
    expect(supervisor?.withdrawalDeadline?.citation.citation).toBe('W. Va. Code § 3-5-11(b)(1)');
    expect(supervisor?.whereToFile?.value).toBe('the clerk of the county commission');
    expect(supervisor?.closesOn.citation.quote).toContain('last Saturday in January');
    expect(supervisor?.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
    const [park] = tracksOf(PARK, contest);
    expect(park?.fee?.value).toEqual({ kind: 'fixed', cents: 1000 });
    expect(park?.whereToFile).toBeNull();
    // No track for a contest that is not the primary-day election.
    expect(tracksOf(SUPERVISORS, { date: '2026-11-03', kind: 'general', party: null })).toEqual([]);
    expect(tracksOf(SUPERVISORS, { date: '2026-05-12', kind: 'primary', party: null })).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of WV_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracksOf(
          fixtureOffice('WV', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        )) {
          expect(track.closesTime, fixtureCase.id).toBeNull();
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    const on = '2026-01-05';
    for (const officeTypeId of wvSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'WV');
          }).not.toThrow();
          expect(template.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
          expect(declaration?.note?.quote).toContain(
            track === 'write_in' ? 'write-in candidate' : 'sworn statement',
          );
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', on)).toBeNull();
    }
    expect(
      rules.runPlan('soil-water-conservation-board', null, on)?.steps[0]?.note?.quote,
    ).toContain('landowners in the district');
    expect(rules.runPlan('fire-district-board', 'nonpartisan', on)).toBeNull();
    expect(rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // The state's first 2028 window in data/wave-dates.yaml is computed from the statute.
    const text = JSON.stringify(WV_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toContain('2028-01-10');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
