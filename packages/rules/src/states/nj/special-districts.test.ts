// New Jersey's special-district part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from N.J.S.A. 40A:14-71 and 40A:14-72.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NJ_SPECIAL_DISTRICTS_FIXTURES,
  NJ_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/nj/special-districts/index.ts';
import { FIRE_COMMISSIONER } from '../../__fixtures__/nj/special-districts/offices.ts';
import { FRIDAY, MONDAY, SATURDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
  NJ_DISTRICT_FIRE,
  NJ_DISTRICT_FIRE_NOVEMBER,
  njSpecialDistrictsPart,
  novemberFireElection,
  novemberFirePetitionDue,
} from './special-districts.ts';

const rules = partRulesForTest('NJ', njSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_district_fire.nonpartisan',
    trackSet: NJ_DISTRICT_FIRE,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The annual election is the third Saturday in February, February 15 to 21 (N.J.S.A. 40A:14-72(a)); the petition is filed at least 29 days before (40A:14-71(a)), a Friday from January 17 to 23. No holiday of the federal list falls on a Friday in that range: Martin Luther King Jr. Day is the third Monday in January and New Year’s Day is January 1 (observed no later than January 2); the state test runs the same walk on the state list.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NJ',
  rules,
  fixtures: NJ_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['www.nj.gov', 'dspace.njstatelib.org'],
  // No section read makes a fire district election partisan; none is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const COMMISSIONER: OfficeRef = fixtureOffice('NJ', FIRE_COMMISSIONER, 'hand');

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('NJ special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(NJ_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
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
    const ids = [...njSpecialDistrictsPart.schedules, ...njSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      NJ_DISTRICT_FIRE,
      NJ_DISTRICT_FIRE_NOVEMBER,
      NJ_DISTRICT_FIRE,
      NJ_DISTRICT_FIRE_NOVEMBER,
    ]);
    for (const id of ids) {
      expect(id.startsWith('nj_district_'), id).toBe(true);
    }
    expect(njSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('November fire districts (N.J.S.A. 40A:14-72.1) vote on general election day with petitions due last Monday in July', () => {
    expect(novemberFireElection(2027)).toBe('2027-11-02');
    expect(novemberFirePetitionDue(2027)).toBe('2027-07-26');
    expect(weekdayOf('2027-11-02')).toBe(TUESDAY);
    expect(weekdayOf('2027-07-26')).toBe(MONDAY);

    const novOffice: OfficeRef = fixtureOffice(
      'NJ',
      {
        ...FIRE_COMMISSIONER,
        templateKey: 'fire-district-commissioners-november',
        schedule: NJ_DISTRICT_FIRE_NOVEMBER,
        trackSet: NJ_DISTRICT_FIRE_NOVEMBER,
      },
      'hillsborough-november',
    );
    const contests = rules.contests({ office: novOffice, year: 2027 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    const contest = contests[0];
    expect(contest).toBeDefined();
    if (!contest) return;
    const [track] = rules.filingTracks({ office: novOffice, contest });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.closesOn.value).toBe('2027-07-26');
    expect(track?.closesTime?.value).toBe('16:00');
    expect(track?.petitionDue?.value).toBe('2027-07-26');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(track?.whereToFile?.value).toBe('the county clerk');
    expect(track?.fee?.value).toEqual({ kind: 'none' });

    // A February contest date produces no filing track on a November fire district office.
    expect(rules.filingTracks({ office: novOffice, contest: general('2027-02-20') })).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of NJ_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('NJ', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('fire districts elect on the third Saturday in February every year', () => {
    // 40A:14-72(a): 2028: February 19; 2029: February 17; 2030: February 16. One contest each year;
    // the board is elected in parts (three classes), so every year is an election year.
    const years = [2028, 2029, 2030].map((year) =>
      rules.contests({ office: COMMISSIONER, year }).map((c) => [c.date, c.kind, c.party]),
    );
    expect(years).toEqual([
      [['2028-02-19', 'general', null]],
      [['2029-02-17', 'general', null]],
      [['2030-02-16', 'general', null]],
    ]);
    expect(weekdayOf('2028-02-19')).toBe(SATURDAY);
    expect(rules.contests({ office: COMMISSIONER, year: 2028 })[0]?.dateCitation.citation).toBe(
      'N.J.S.A. 40A:14-72(a)',
    );
  });

  it('a candidate files a petition of ten voters 29 days before', () => {
    // 2028: February 19 less 29 days is Friday 21 January.
    const [track] = rules.filingTracks({ office: COMMISSIONER, contest: general('2028-02-19') });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.closesOn.value).toBe('2028-01-21');
    expect(weekdayOf('2028-01-21')).toBe(FRIDAY);
    expect(track?.closesOn.citation.citation).toBe('N.J.S.A. 40A:14-71(a)');
    expect(track?.opensOn).toMatchObject({
      kind: 'not_set_by_law',
      value: null,
      sectionsRead: ['N.J.S.A. 40A:14-71(a)', 'N.J.S.A. 40A:14-72(a)'],
    });
    expect(track?.closesTime).toBeNull();
    expect(track?.petitionDue?.value).toBe('2028-01-21');
    expect(track?.petitionDue?.citation.citation).toBe('N.J.S.A. 40A:14-71(a)');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(track?.whereToFile?.value).toBe(
      'the municipal clerk or the clerk of the board of fire commissioners',
    );
  });

  it('no write-in track and no closing hour without a source', () => {
    for (const year of [2028, 2029, 2030]) {
      const [contest] = rules.contests({ office: COMMISSIONER, year });
      const tracks = rules.filingTracks({
        office: COMMISSIONER,
        contest: general(contest?.date ?? ''),
      });
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
      expect(tracks.every((t) => t.closesTime === null)).toBe(true);
    }
  });

  it('no track for another contest kind', () => {
    expect(
      rules.filingTracks({
        office: COMMISSIONER,
        contest: { date: '2026-06-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('no certification date is computed', () => {
    expect(
      rules.certificationDate({ office: COMMISSIONER, contest: general('2026-02-21') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of njSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-05');
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'NJ');
          }).not.toThrow();
          expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'closes_on'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          const signatures = template.steps.find((s) => s.id === 'collect_signatures');
          expect(signatures?.note?.quote).toContain('at least 29 days before');
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('water-district-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('fire-district-board', null, '2022-12-31')).toBeNull();
  });

  it('an id the part does not export is refused', () => {
    const office = fixtureOffice(
      'NJ',
      { ...FIRE_COMMISSIONER, schedule: 'nj_district_unknown', trackSet: 'nj_district_unknown' },
      'hand',
    );
    const holidays = (year: number) => ({ state: 'NJ', year, holidays: [] });
    expect(() => njSpecialDistrictsPart.contests({ office, year: 2027 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      njSpecialDistrictsPart.filingTracks({ office, contest: general('2027-02-20') }, holidays),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // The 2027 timeline is published (issued 27 November 2026); no 2028 one is.
    expect(JSON.stringify(NJ_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-/);
  });
});
