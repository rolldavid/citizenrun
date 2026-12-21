// Mississippi's special-district part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from the Secretary of State's 2024 and
// 2026 election calendars, the 2024 and 2026 candidate qualifying guides, the levee districts' acts
// and Laws 2025, House Bill 293.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MS_SPECIAL_DISTRICTS_DECLARED_RULES,
  MS_SPECIAL_DISTRICTS_FIXTURES,
  MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
  MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES,
} from '../../__fixtures__/ms/special-districts/index.ts';
import {
  COAHOMA_YMD_LEVEE_COMMISSIONERS,
  WASHINGTON_LEVEE_COMMISSIONERS,
} from '../../__fixtures__/ms/special-districts/offices.ts';
import { FRIDAY, MONDAY, SUNDAY, THURSDAY, daysBefore, weekdayOf } from '../../dates.ts';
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
  isStatuteCase,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { msHolidays } from './holidays.ts';
import { msSpecialDistrictsPart } from './special-districts.ts';

const rules = partRulesForTest('MS', msSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'MS',
  rules,
  fixtures: MS_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules: MS_SPECIAL_DISTRICTS_DECLARED_RULES,
  officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
  // The Yazoo-Mississippi Delta Levee District's commissioners are nominated at party primaries;
  // the Mississippi Levee District's, of the same office type, by petition only.
  partisanOfficeTypes: ['water-district-board'],
  partyPrimaryExempt: false,
};

const WASHINGTON: OfficeRef = fixtureOffice('MS', WASHINGTON_LEVEE_COMMISSIONERS, 'hand');
const COAHOMA: OfficeRef = fixtureOffice('MS', COAHOMA_YMD_LEVEE_COMMISSIONERS, 'hand');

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

  it('the declarations hold on Mississippi’s own holiday list', async () => {
    // The state test composes the parts with the statewide family's holidays.
    const withState: StateSuiteInput = {
      ...suite,
      rules: partRulesForTest('MS', msSpecialDistrictsPart, msHolidays),
    };
    await eachZone(() => {
      expect([
        ...checkMatchesCalendar(withState),
        ...checkThreeYearsAndRoll(withState),
        ...checkPartyAndIndependent(withState),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...msSpecialDistrictsPart.schedules, ...msSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      'ms_district_levee',
      'ms_district_ymd_levee',
      'ms_district_levee_petition',
      'ms_district_ymd_levee_partisan',
    ]);
    for (const id of ids) {
      expect(id.startsWith('ms_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    let seen = 0;
    for (const fixture of [
      ...MS_SPECIAL_DISTRICTS_FIXTURES,
      ...MS_SPECIAL_DISTRICTS_STATE_FIXTURES,
    ]) {
      for (const fixtureContest of fixture.contests) {
        const office = fixtureOffice('MS', fixtureContest.office, fixtureContest.id);
        for (const contest of rules.contests({ office, year: fixtureContest.year })) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size, fixtureContest.id).toBe(kinds.length);
          seen += kinds.length;
        }
      }
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('MS', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toHaveLength(1);
        seen += kinds.length;
      }
    }
    expect(seen).toBeGreaterThan(0);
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
    // The Yazoo-Mississippi Delta Levee District's next election is in 2028, which no calendar has
    // published.
    for (const year of [2022, 2025, 2026, 2027, 2028, 2032]) {
      expect(rules.contests({ office: COAHOMA, year }), String(year)).toEqual([]);
    }
  });

  it('runoffs have no filing tracks', () => {
    expect(
      rules.filingTracks({
        office: WASHINGTON,
        contest: { date: '2026-06-23', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
    for (const party of ['republican', 'democratic']) {
      expect(
        rules.filingTracks({
          office: COAHOMA,
          contest: { date: '2024-04-02', kind: 'primary_runoff', party },
        }),
        party,
      ).toEqual([]);
    }
  });

  it('the Yazoo-Mississippi Delta Levee District votes with the 2024 presidential primary', () => {
    // The 2024 calendar: "PRIMARY ELECTION DAY: Yazoo-Mississippi Delta Levee District
    // Commissioner" on 12 March, "PRIMARY RUNOFF ELECTION DAY" on 2 April and "GENERAL ELECTION
    // DAY" on 5 November; each party holds its own primary and runoff.
    expect(
      rules.contests({ office: COAHOMA, year: 2024 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2024-03-12', 'primary', 'republican'],
      ['2024-03-12', 'primary', 'democratic'],
      ['2024-04-02', 'primary_runoff', 'republican'],
      ['2024-04-02', 'primary_runoff', 'democratic'],
      ['2024-11-05', 'general', null],
    ]);
    for (const c of rules.contests({ office: COAHOMA, year: 2024 })) {
      expect(c.electsOutright).toBe(false);
      expect(c.dateCitation.quote).toContain('Yazoo-Mississippi Delta Levee District');
    }
  });

  it('party and independent candidates qualify with the circuit clerk by 12 January 2024', () => {
    // The 2024 guide: party candidates file "no later than 5:00 p.m. on January 12, 2024" with a
    // $100.00 fee; independents file the same day with a petition of fifty electors and a fee of
    // one hundred dollars. The calendar opens qualifying on 2 January. 12 January 2024 is a Friday.
    expect(weekdayOf('2024-01-12')).toBe(FRIDAY);
    const party = rules.filingTracks({
      office: COAHOMA,
      contest: { date: '2024-03-12', kind: 'primary', party: 'democratic' },
    });
    expect(party.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
      ['party_primary', '2024-01-02', '2024-01-12'],
    ]);
    const [partyTrack] = party;
    expect(partyTrack?.closesTime?.value).toBe('17:00');
    expect(partyTrack?.closesTime?.citation.quote).toContain('Qualifying Deadline, 5:00 p.m.');
    expect(partyTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(partyTrack?.fee?.citation.quote).toContain('qualifying fee in the amount of $100.00');
    expect(partyTrack?.signatures?.value).toEqual({ kind: 'none' });
    expect(partyTrack?.petitionDue).toBeNull();
    expect(partyTrack?.whereToFile?.value).toBe(
      'the circuit clerk of the county of the candidate’s residence',
    );

    const independent = rules.filingTracks({
      office: COAHOMA,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(
      independent.map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.petitionDue?.value]),
    ).toEqual([['independent', '2024-01-02', '2024-01-12', '2024-01-12']]);
    const [independentTrack] = independent;
    expect(independentTrack?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(independentTrack?.signatures?.citation.quote).toContain(
      'petition signed by not less than fifty (50) qualified electors',
    );
    expect(independentTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(independentTrack?.closesTime?.value).toBe('17:00');
    for (const track of [...party, ...independent]) {
      expect(track.closesOn.citation.validFrom).toBe('2024-01-01');
      expect(track.closesOn.citation.validTo).toBe('2024-12-31');
    }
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
      expect(
        tracks.map((t) => [t.track, t.opensOn, t.closesOn.value, t.petitionDue?.value]),
      ).toEqual([['independent', null, deadline, deadline]]);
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

  it('from HB 293 the district qualifies seventy-five days before the March primary', () => {
    // Laws 2025, HB 293, section 4: the primaries on the second Tuesday in March, the deadline
    // "by 5:00 p.m. seventy-five (75) days before the congressional preference primary", moved to
    // the next business day. 14 March 2028 less 75 days is Thursday, 30 December 2027; 9 March
    // 2032 less 75 days is Thursday, 25 December 2031, Christmas Day, so Friday the 26th.
    expect(daysBefore('2028-03-14', 75)).toBe('2027-12-30');
    expect(daysBefore('2032-03-09', 75)).toBe('2031-12-25');
    expect(weekdayOf('2027-12-30')).toBe(THURSDAY);
    expect(weekdayOf('2031-12-25')).toBe(THURSDAY);
    for (const [primary, generalDay, deadline] of [
      ['2028-03-14', '2028-11-07', '2027-12-30'],
      ['2032-03-09', '2032-11-02', '2031-12-26'],
    ] as const) {
      const party = rules.filingTracks({
        office: COAHOMA,
        contest: { date: primary, kind: 'primary', party: 'republican' },
      });
      expect(party.map((t) => [t.track, t.opensOn, t.closesOn.value, t.closesTime?.value])).toEqual(
        [['party_primary', null, deadline, '17:00']],
      );
      const [partyTrack] = party;
      expect(partyTrack?.closesOn.citation.citation).toContain('HB 293, sec. 4');
      expect(partyTrack?.closesOn.citation.quote).toContain(
        'seventy-five (75) days before the congressional preference primary',
      );
      expect(partyTrack?.closesOn.citation.validFrom).toBe('2025-07-01');
      expect(partyTrack?.fee?.value).toEqual({ kind: 'none' });
      expect(partyTrack?.fee?.citation.quote).toBe(
        'There are no qualifying fees for Yazoo-Mississippi Delta Levee District Commissioner candidates.',
      );
      expect(partyTrack?.whereToFile?.value).toBe(
        'the circuit clerk of the county of the candidate’s residence',
      );

      const independent = rules.filingTracks({ office: COAHOMA, contest: general(generalDay) });
      expect(
        independent.map((t) => [
          t.track,
          t.opensOn,
          t.petitionOpens,
          t.closesOn.value,
          t.petitionDue?.value,
          t.closesTime?.value,
        ]),
      ).toEqual([['independent', null, null, deadline, deadline, '17:00']]);
      const [independentTrack] = independent;
      expect(independentTrack?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      expect(independentTrack?.closesOn.citation.quote).toContain(
        'on the same date by which candidates are required to pay the fee',
      );
    }
    // Before 1 July 2025 the published 2024 table still answers.
    const [track2024] = rules.filingTracks({
      office: COAHOMA,
      contest: { date: '2024-03-12', kind: 'primary', party: 'republican' },
    });
    expect(track2024?.closesOn.value).toBe('2024-01-12');
  });

  it('run plans pass the shared check', () => {
    const on = '2026-01-05';
    for (const officeTypeId of msSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'MS');
          }).not.toThrow();
          expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
    }
    expect(rules.runPlan('water-district-board', 'nonpartisan', on)).toBeNull();
    expect(rules.runPlan('fire-district-board', 'independent', on)).toBeNull();
    expect(rules.runPlan('water-district-board', 'independent', '2021-12-31')).toBeNull();
  });

  it('a date no calendar has published is only in a statute case', () => {
    // D-380: a published fixture holds published dates only; D-969: a later cycle's case is worked
    // by hand from its statute and marked so.
    const published = JSON.stringify(MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES);
    expect(published).not.toMatch(/2027-|2028-|203[0-9]-/);
    expect(
      MS_SPECIAL_DISTRICTS_PUBLISHED_FIXTURES.flatMap((f) => f.cases).filter(isStatuteCase),
    ).toEqual([]);
    const statuteCases = MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES.flatMap((f) => f.cases);
    expect(statuteCases.map((c) => c.contest.date)).toEqual([
      '2028-06-06',
      '2028-03-14',
      '2028-11-07',
      '2032-03-09',
      '2032-11-02',
    ]);
    for (const fixture of MS_SPECIAL_DISTRICTS_STATUTE_FIXTURES) {
      expect(fixture.contests).toEqual([]);
      for (const c of fixture.cases) {
        expect(isStatuteCase(c), c.id).toBe(true);
      }
    }
  });
});
