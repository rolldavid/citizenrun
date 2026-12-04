// Mississippi's special-district part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from the Secretary of State's 2024 and
// 2026 election calendars and the levee district's acts.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MS_SPECIAL_DISTRICTS_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/ms/special-districts/index.ts';
import { WASHINGTON_LEVEE_COMMISSIONERS } from '../../__fixtures__/ms/special-districts/offices.ts';
import { MONDAY, SUNDAY, daysBefore, weekdayOf } from '../../dates.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { msSpecialDistrictsPart } from './special-districts.ts';

const rules = partRulesForTest('MS', msSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'MS',
  rules,
  fixtures: MS_SPECIAL_DISTRICTS_FIXTURES,
  // The fixtures hold the levee district's contests only; no filing case is fixtured, because the
  // 2022 calendar gives the petition deadline unmoved on a Sunday and the 2024 and 2026 calendars
  // move it to the Monday after, so no one rule reproduces three published years.
  declaredRules: [],
  officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
  // Levee commissioners are put on the ballot by petition; no party nominates them.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const WASHINGTON: OfficeRef = fixtureOffice('MS', WASHINGTON_LEVEE_COMMISSIONERS, 'hand');

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('MS special-district rules', () => {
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
    const ids = [...msSpecialDistrictsPart.schedules, ...msSpecialDistrictsPart.trackSets];
    expect(ids).toEqual(['ms_district_levee', 'ms_district_levee_petition']);
    for (const id of ids) {
      expect(id.startsWith('ms_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of [
      ...MS_SPECIAL_DISTRICTS_FIXTURES,
      ...MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
    ]) {
      for (const fixtureContest of fixture.contests) {
        const office = fixtureOffice('MS', fixtureContest.office, fixtureContest.id);
        for (const contest of rules.contests({ office, year: fixtureContest.year })) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size, fixtureContest.id).toBe(kinds.length);
        }
      }
    }
  });

  it('the runoff is three weeks after the general', () => {
    expect(
      rules.contests({ office: WASHINGTON, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2026-06-02', 'general', null],
      ['2026-06-23', 'general_runoff', null],
    ]);
    const [, runoff] = rules.contests({ office: WASHINGTON, year: 2026 });
    expect(runoff?.dateCitation.quote).toContain(
      'runoff general elections shall be held three (3) weeks thereafter',
    );
  });

  it('a year no calendar has published has no contest', () => {
    for (const year of [2021, 2023, 2025, 2027, 2028, 2030]) {
      expect(rules.contests({ office: WASHINGTON, year }), String(year)).toEqual([]);
    }
  });

  it('runoffs have no filing tracks', () => {
    expect(
      rules.filingTracks({
        office: WASHINGTON,
        contest: { date: '2026-06-23', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('the petition is due on the Monday after the thirtieth day before the election', () => {
    // Thirty days before a Tuesday is always a Sunday: 5 May 2024 and 3 May 2026. The calendars
    // give "6th Qualifying Deadline, 5:00 p.m." in May 2024 and "4th Qualifying Deadline, 5:00
    // p.m.: Mississippi Levee Commissioners." in May 2026.
    expect([daysBefore('2024-06-04', 30), daysBefore('2026-06-02', 30)]).toEqual([
      '2024-05-05',
      '2026-05-03',
    ]);
    expect(weekdayOf('2024-05-05')).toBe(SUNDAY);
    for (const [election, deadline] of [
      ['2024-06-04', '2024-05-06'],
      ['2026-06-02', '2026-05-04'],
    ] as const) {
      const tracks = rules.filingTracks({ office: WASHINGTON, contest: general(election) });
      expect(tracks.map((t) => [t.track, t.opensOn, t.closesOn.value])).toEqual([
        ['independent', null, deadline],
      ]);
      expect(weekdayOf(deadline)).toBe(MONDAY);
      const [track] = tracks;
      expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      expect(track?.closesOn.citation.quote).toContain(
        'by a petition filed not less than thirty (30) days previous to the date of the election',
      );
      expect(track?.whereToFile?.value).toBe(
        'the circuit clerk of the county and levee district from which election is sought',
      );
      expect(track?.fee).toBeNull();
      expect(track?.closesTime).toBeNull();
    }
  });

  it('run plans pass the shared check', () => {
    const on = '2026-01-05';
    for (const officeTypeId of msSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'MS');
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
        }
      }
    }
    expect(rules.runPlan('water-district-board', 'party_primary', on)).toBeNull();
    expect(rules.runPlan('fire-district-board', 'independent', on)).toBeNull();
    expect(rules.runPlan('water-district-board', 'independent', '2021-12-31')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    const text = JSON.stringify(MS_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
