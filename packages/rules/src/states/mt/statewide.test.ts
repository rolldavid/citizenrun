// Montana's statewide family part, run alone on the state's holidays (D-950). Every expected date is
// worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MT_STATEWIDE_FIXTURES } from '../../__fixtures__/mt/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  STATE_AUDITOR,
  STATE_REPRESENTATIVE,
  commissioner,
  senator,
} from '../../__fixtures__/mt/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { mtHolidays } from './holidays.ts';
import { MT_STATEWIDE_RUN_PLAN_TYPES, mtPrimaryDay, mtStatewidePart } from './statewide.ts';

const rules = partRulesForTest('MT', mtStatewidePart, mtHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. The declaration closes 85 days
 * before the primary (to 2024) or 90 days before it (from 2025): the primary is the first Tuesday
 * after the first Monday in June (June 2 to 8), so the close is a Monday from March 9 to 15 or a
 * Wednesday from March 4 to 10. MCA 1-1-216 names no holiday in March, so 1-1-307 never moves it.
 */
const WRITE_IN_STATUTE = {
  citation: 'MCA 13-10-211(1)',
  sourceUrl:
    'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html',
  quote: 'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
  validFrom: '2025-01-01',
  validTo: null,
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mt.mt_partisan.party_primary',
    trackSet: 'mt_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The declaration closes on a Monday, March 9 to 15 (to 2024), or a Wednesday, March 4 to 10 (from 2025); MCA 1-1-216 names no holiday in March.',
    },
  },
  {
    // The petitions' week-before day is the Monday a week before the day before the primary, the
    // last Monday in May: Memorial Day (1-1-216), so 1-1-307 always moves it to the Tuesday. The
    // 2026 calendar marks the move; the 2024 calendar prints the unmoved Monday, so its cases state
    // only the declaration's day (D-962: the newest calendar governs).
    id: 'mt.mt_partisan.independent',
    trackSet: 'mt_partisan',
    track: 'independent',
    rolled: {
      caseId: 'mt-2026-general-house-independent',
      field: 'petitionDue',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_partisan.write_in',
    trackSet: 'mt_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'MCA 13-10-211(1) since Ch. 643, L. 2025: the 90th day before the election, a Wednesday: March 4 to 10 before the June primary and August 4 to 10 before the November general. No Montana holiday of MCA 1-1-216 falls there.',
    },
    years: {
      newRegime: true,
      since: '2025-01-01',
      statute: WRITE_IN_STATUTE,
      fields: ['closesOn'],
      reason:
        'Ch. 643, L. 2025 set the 90-day write-in deadline; its first contests are the 2026 primary and general, both fixtured from the 2026 calendar.',
    },
  },
];

runStateRulesSuite({
  state: 'MT',
  rules,
  fixtures: MT_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: [
    'legmt.gov',
    'sosmt.gov',
    'yellowstonecountymt.gov',
    'bighorncountymt.gov',
    'beaverheadcountymt.gov',
  ],
  // Every office of this family is nominated at a party primary (13-10-601 (1)) and may be
  // nominated by an independent petition (13-10-501).
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'utility-commission',
    'state-senate',
    'state-house',
  ],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'MT',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const representative = office(STATE_REPRESENTATIVE);
const governor = office(GOVERNOR);

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

function years(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('MT statewide part', () => {
  it('the 2026 declaration window', async () => {
    await eachZone(() => {
      const tracks = rules.filingTracks({
        office: representative,
        contest: primary('2026-06-02', 'republican'),
      });
      const party = tracks.find((t) => t.track === 'party_primary');
      // Yellowstone County: "Filing dates: Tuesday, Feb. 17 through 5 p.m. Wednesday, March 4".
      expect(party?.opensOn?.value).toBe('2026-02-17');
      expect(party?.closesOn.value).toBe('2026-03-04');
      expect(party?.closesTime?.value).toBe('17:00');
      expect(party?.closesOn.citation.citation).toBe('MCA 13-10-201(7)');
      expect(party?.whereToFile?.value).toBe('the Secretary of State');
      expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 1500 });
      expect(party?.signatures?.value).toEqual({ kind: 'none' });
      expect(party?.withdrawalDeadline?.value).toBe('2026-03-04');
      expect(party?.alternatives).toHaveLength(1);
      expect(party?.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
      expect(party?.alternatives[0]?.signatures.value).toEqual({
        kind: 'percent_of_votes',
        percent: 5,
        base: 'last_same_office',
      });
      // 13-10-211 (1): a write-in declares by 5 p.m. on the 90th day before the election.
      const writeIn = tracks.find((t) => t.track === 'write_in');
      expect(writeIn?.closesOn.value).toBe('2026-03-04');
      expect(writeIn?.closesTime?.value).toBe('17:00');
      expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
      // The governor's fee is 1% of the salary (13-10-202 (4)).
      const [governorTrack] = rules.filingTracks({
        office: governor,
        contest: primary('2028-06-06', 'democratic'),
      });
      expect(governorTrack?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    });
  });

  it('the 2024 window under the 2023 Code', async () => {
    await eachZone(() => {
      const [track] = rules.filingTracks({
        office: governor,
        contest: primary('2024-06-04', 'republican'),
      });
      expect(track?.closesOn.citation.citation).toBe('MCA 13-10-201(7) (2023)');
      expect(track?.closesOn.citation.sourceUrl).toContain('/bills/2023/mca/');
      expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2024-01-11', '2024-03-11']);
      // No write-in track is given under the 2023 text (its several ballot dates).
      expect(
        rules
          .filingTracks({ office: governor, contest: primary('2024-06-04', 'republican') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('the independent petition', async () => {
    await eachZone(() => {
      // 2030: June 1 is a Saturday, the first Monday June 3, the primary June 4. The petition is
      // filed before the primary: Monday June 3. A week earlier is Monday May 27, Memorial Day
      // (the last Monday in May, 1-1-216 (1)(e)), so 1-1-307 moves it to Tuesday May 28.
      expect(mtPrimaryDay(2030)).toBe('2030-06-04');
      const tracks = rules.filingTracks({ office: representative, contest: general('2030-11-05') });
      const petition = tracks.find((t) => t.track === 'independent');
      expect(petition?.closesOn.value).toBe('2030-06-03');
      expect(petition?.closesTime).toBeNull();
      expect(petition?.petitionDue?.value).toBe('2030-05-28');
      expect(petition?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 4,
        base: 'last_same_office',
      });
      expect(petition?.signatures?.citation.citation).toBe('MCA 13-10-502(2)(b)');
      // 90 days before November 5, 2030 is Wednesday August 7.
      expect(tracks.find((t) => t.track === 'write_in')?.closesOn.value).toBe('2030-08-07');
      // 2024 under the 2023 Code: 5% of the vote; the primary June 4, the petition by June 3, and
      // a week earlier Memorial Day May 27, moved to May 28.
      const [old] = rules.filingTracks({ office: governor, contest: general('2024-11-05') });
      expect([old?.track, old?.closesOn.value, old?.petitionDue?.value]).toEqual([
        'independent',
        '2024-06-03',
        '2024-05-28',
      ]);
      expect(old?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 5,
        base: 'last_same_office',
      });
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // 13-1-107 (1): June 2, 2026; 13-1-104: November 3. The 2026 primary's three party ballots.
      expect(dates(representative, 2026)).toEqual([
        '2026-06-02 primary democratic',
        '2026-06-02 primary libertarian',
        '2026-06-02 primary republican',
        '2026-11-03 general null',
      ]);
      expect(dates(representative, 2027)).toEqual([]);
      // No official page read names the 2024 primary's party ballots: the general alone.
      expect(dates(governor, 2024)).toEqual(['2024-11-05 general null']);
      // The executive officers with the presidential elections; 2028: June 6 and November 7.
      expect(years(governor, 2024, 2033)).toEqual([2024, 2028, 2032]);
      expect(dates(office(ATTORNEY_GENERAL), 2028)[0]).toBe('2028-06-06 primary democratic');
      expect(years(office(STATE_AUDITOR), 2024, 2029)).toEqual([2024, 2028]);
    });
  });

  it('the public service commission rotates by district', async () => {
    await eachZone(() => {
      // 2022: districts 1 and 5; four-year terms (69-1-105 (1)), so 2, 3 and 4 in 2024 and 2028.
      expect(years(office(commissioner(1)), 2022, 2030)).toEqual([2022, 2026, 2030]);
      expect(years(office(commissioner(5)), 2022, 2030)).toEqual([2022, 2026, 2030]);
      for (const district of [2, 3, 4] as const) {
        expect(years(office(commissioner(district)), 2022, 2030)).toEqual([2024, 2028]);
      }
      const unknown = office({ ...commissioner(1), templateKey: 'public-service-commissioner' });
      expect(years(unknown, 2022, 2030)).toEqual([]);
    });
  });

  it('the senate groups and the clerk', async () => {
    await eachZone(() => {
      expect(years(office(senator('A')), 2022, 2032)).toEqual([2024, 2028, 2032]);
      expect(years(office(senator('B')), 2022, 2032)).toEqual([2022, 2026, 2030]);
      expect(years(representative, 2022, 2026)).toEqual([2022, 2024, 2026]);
      const clerk = office({
        templateKey: 'clerk-of-the-supreme-court',
        officeTypeId: 'statewide-executive-other',
        schedule: 'mt_clerk',
        trackSet: 'mt_partisan',
      });
      // 3-2-401: six years; the clerk was elected in 2018 and 2024.
      expect(years(clerk, 2022, 2036)).toEqual([2024, 2030, 2036]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixtureCase of MT_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
      for (const contest of [general('2026-11-03'), primary('2026-06-02', 'democratic')]) {
        const kinds = rules.filingTracks({ office: representative, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    });
  });

  it('results have no fixed certification day', () => {
    // 13-15-502: "Within 27 days after the election, or sooner if the returns are all received".
    expect(rules.certificationDate({ office: governor, contest: general('2028-11-07') })).toBe(
      null,
    );
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = mtHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('MCA 1-1-216');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // July 4, 2026 is a Saturday: the preceding Friday. The general election day November 3.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-03',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // No general election day in an odd year; Christmas 2027 is a Saturday: Friday December 24.
      const odd = mtHolidays(2027).holidays.map((h) => h.date);
      expect(odd).not.toContain('2027-11-02');
      expect(odd).toContain('2027-12-24');
      expect(() => mtHolidays(2020)).toThrow(RangeError);
    });
  });

  it('run plans for a party-primary filer and an independent filer', () => {
    const expected = [
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ];
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-house', track, '2026-02-01');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'MT');
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(expected);
        expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
          'MCA 13-37-201(2)(a)',
        );
      }
    }
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'nonpartisan',
      'independent',
      'write_in',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of MT_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'MT');
          }).not.toThrow();
        }
      }
    }
    // Seven office types, each with party_primary, independent, write_in and no track.
    expect(checked).toBe(7 * 4);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'nonpartisan', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('ids carry the family prefix', () => {
    for (const id of [...mtStatewidePart.schedules, ...mtStatewidePart.trackSets]) {
      expect(id).toMatch(/^mt_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^mt_(county|muni|school|district|court|party)_/);
    }
  });

  it('no computed date in a fixture', () => {
    // The state's first 2028 window in the wave dates is computed from statute (2027-12-09).
    const text = JSON.stringify(MT_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2027-12-09');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
