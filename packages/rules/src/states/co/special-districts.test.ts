// Colorado's special-district part alone (D-951), on the federal holiday list. Every expected date
// below is worked by hand from the cited sections (1-13.5-111, 1-13.5-303, 1-13.5-305, 1-13.5-107,
// 32-9-111, 1-4-802); none is a fixture (D-380).
import { describe, expect, it } from 'vitest';
import { CO_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/co/special-districts/index.ts';
import {
  FIRE_PROTECTION_DISTRICT_BOARD,
  RTD_DIRECTOR,
} from '../../__fixtures__/co/special-districts/offices.ts';
import { FRIDAY, MONDAY, isBusinessDay, federalHolidays, weekdayOf } from '../../dates.ts';
import { fixtureOffice } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CO_DISTRICT_REGULAR,
  CO_DISTRICT_RESTRICTED,
  CO_DISTRICT_RTD,
  CO_DISTRICT_RTD_PETITION,
  CO_DISTRICT_SELF_NOMINATION,
  coSpecialDistrictsPart,
  regularSpecialDistrictElection,
} from './special-districts.ts';

const rules = partRulesForTest('CO', coSpecialDistrictsPart);
const BOARD: OfficeRef = fixtureOffice('CO', FIRE_PROTECTION_DISTRICT_BOARD, 'hand');
const RTD: OfficeRef = fixtureOffice('CO', RTD_DIRECTOR, 'hand');

function regular(year: number): ContestRef {
  return { date: regularSpecialDistrictElection(year), kind: 'general', party: null };
}

const RTD_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('CO special-district rules', () => {
  // The published calendars (the division of local government's special-district calendar and the
  // districts' own calls for nominations) could not be downloaded and hashed, so the family has no
  // fixture yet; the shared checker's case is added with them.
  it('has no fixture holding a computed date', () => {
    expect(CO_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...coSpecialDistrictsPart.schedules, ...coSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      CO_DISTRICT_REGULAR,
      CO_DISTRICT_RTD,
      CO_DISTRICT_RESTRICTED,
      CO_DISTRICT_SELF_NOMINATION,
      CO_DISTRICT_RTD_PETITION,
    ]);
    for (const id of ids) {
      expect(id.startsWith('co_district_'), id).toBe(true);
    }
  });

  it('the 2027 special-district election', () => {
    // 1-13.5-111 (1): the first Monday of May 2027 is the 3rd, so the election is Tuesday 4 May.
    // 1-13.5-303 (1): sixty-seven days before is Friday 26 February 2027.
    expect(rules.contests({ office: BOARD, year: 2027 })).toMatchObject([
      { date: '2027-05-04', kind: 'general', party: null, electsOutright: false },
    ]);
    const tracks = rules.filingTracks({ office: BOARD, contest: regular(2027) });
    const nomination = tracks.find((t) => t.track === 'nonpartisan');
    expect(nomination?.opensOn?.value).toBe('2027-01-01');
    expect(nomination?.closesOn.value).toBe('2027-02-26');
    expect(nomination?.closesOn.citation.citation).toBe('C.R.S. 1-13.5-303(1)');
    expect(nomination?.closesTime).toBeNull();
    expect(nomination?.signatures?.value).toEqual({ kind: 'none' });
    expect(nomination?.whereToFile?.citation.citation).toBe('C.R.S. 1-13.5-303(4)');
    // 1-13.5-305: sixty-four days before is Monday 1 March 2027.
    expect(tracks.find((t) => t.track === 'write_in')?.closesOn.value).toBe('2027-03-01');
  });

  it('special districts elect in odd years only', () => {
    const dates = [2026, 2027, 2028, 2029].flatMap((year) =>
      rules.contests({ office: BOARD, year }).map((c) => c.date),
    );
    expect(dates).toEqual(['2027-05-04', '2029-05-08']);
    // The odd-year date is in force from 1 July 2022 (HB 18-1039); no earlier contest is generated.
    expect(rules.contests({ office: BOARD, year: 2021 })).toEqual([]);
    expect(rules.contests({ office: BOARD, year: 2023 }).map((c) => c.date)).toEqual([
      '2023-05-02',
    ]);
    expect(rules.contests({ office: BOARD, year: 2025 }).map((c) => c.date)).toEqual([
      '2025-05-06',
    ]);
  });

  it('the self-nomination deadline is a Friday that is a business day in every year to 2060', () => {
    // Sixty-seven days before a Tuesday is a Friday, between 24 February and 2 March; sixty-four is
    // a Monday, between 27 February and 5 March. No federal holiday falls in either range, so
    // 1-13.5-107 (2) never moves either day.
    for (let year = 2023; year <= 2060; year += 2) {
      const tracks = rules.filingTracks({ office: BOARD, contest: regular(year) });
      const closes = tracks.find((t) => t.track === 'nonpartisan')?.closesOn.value ?? '';
      const writeIn = tracks.find((t) => t.track === 'write_in')?.closesOn.value ?? '';
      const cal = { state: 'CO', year, holidays: federalHolidays(year) };
      expect(weekdayOf(closes), closes).toBe(FRIDAY);
      expect(weekdayOf(writeIn), writeIn).toBe(MONDAY);
      expect(isBusinessDay(closes, cal), closes).toBe(true);
      expect(isBusinessDay(writeIn, cal), writeIn).toBe(true);
      expect(closes >= `${String(year)}-02-24` && closes <= `${String(year)}-03-02`, closes).toBe(
        true,
      );
    }
  });

  it('a contest other than the regular election has no self-nomination track', () => {
    expect(
      rules.filingTracks({
        office: BOARD,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('the transit district and restricted-electorate districts generate no Title 32 contest', () => {
    const restricted: OfficeRef = {
      ...BOARD,
      schedule: CO_DISTRICT_RESTRICTED,
      officeTypeId: 'soil-water-conservation-board',
    };
    for (const year of [2024, 2026, 2027, 2028]) {
      expect(rules.contests({ office: RTD, year })).toEqual([]);
      expect(rules.contests({ office: restricted, year })).toEqual([]);
    }
    const tracks = rules.filingTracks({ office: RTD, contest: RTD_2026 });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
  });

  it('the transit director petition of 2026', () => {
    // 1-4-802 (1)(f)(I): 117 days before 3 November 2026 is Thursday 9 July, 5 p.m.;
    // (1)(d)(I): circulation from 173 days before, Thursday 14 May.
    const [track] = rules.filingTracks({ office: RTD, contest: RTD_2026 });
    expect(track?.closesOn.value).toBe('2026-07-09');
    expect(track?.petitionDue?.value).toBe('2026-07-09');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.petitionOpens?.value).toBe('2026-05-14');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 250 });
    expect(track?.whereToFile?.value).toBe('the Secretary of State');
    // The text read is in force from 1 June 2026; earlier contests get no track from this part.
    expect(
      rules.filingTracks({
        office: RTD,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('one track of each kind', () => {
    const contests = [regular(2023), regular(2025), regular(2027), regular(2029)];
    for (const contest of contests) {
      const kinds = rules.filingTracks({ office: BOARD, contest }).map((t) => t.track);
      expect(new Set(kinds).size, contest.date).toBe(kinds.length);
    }
    const rtdKinds = rules.filingTracks({ office: RTD, contest: RTD_2026 }).map((t) => t.track);
    expect(new Set(rtdKinds).size).toBe(rtdKinds.length);
  });

  it('run plans pass the shared check', () => {
    const on = '2026-12-01';
    for (const officeTypeId of coSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'CO');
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
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
    }
  });

  it('distinguishes the regular write-in affidavit from self-nomination and the RTD petition', () => {
    for (const type of [
      'special-district-other',
      'water-district-board',
      'fire-district-board',
      'hospital-district-board',
    ]) {
      const plan = rules.runPlan(type, 'write_in', '2026-12-20');
      if (!plan) throw Error('Missing district write-in plan');
      assertRunPlanTemplate(plan, 'CO');
      const steps = new Map(plan.steps.map((s) => [s.id, s]));
      expect(steps.get('prepare_declaration')).toMatchObject({
        anchor: 'closes_on',
        formKinds: ['declaration'],
        note: {
          ruleCitation: 'C.R.S. 1-13.5-305',
          quote: expect.stringContaining('qualified to assume the duties'),
        },
      });
      expect(steps.get('file_paperwork')?.note?.quote).toContain('not later than sixty-four days');
      expect(steps.get('confirm_on_ballot')?.note?.quote).toContain('if instructed by resolution');
      expect(steps.get('collect_signatures')?.note).toBeNull();
      expect(plan.steps.some((s) => s.note?.quote.includes('self-nomination'))).toBe(false);
      expect(rules.runPlan(type, 'write_in', '2026-12-19')).toBeNull();
    }
    expect(rules.runPlan('transit-board', 'write_in', '2027-01-01')).toBeNull();
    const intent = rules
      .filingTracks({ office: BOARD, contest: regular(2027) })
      .find((t) => t.track === 'write_in');
    expect(intent).toMatchObject({
      opensOn: null,
      closesOn: { value: '2027-03-01' },
      closesTime: null,
      fee: { value: { kind: 'none' } },
      signatures: { value: { kind: 'none' } },
      whereToFile: {
        value: 'the designated election official',
        citation: { quote: expect.stringContaining('an affidavit of intent') },
      },
    });
    expect(intent?.whereToFile?.citation.quote).not.toBe(intent?.closesOn.citation.quote);
  });

  it('run plan for a special-district self-nominee', () => {
    const template = rules.runPlan('fire-district-board', 'nonpartisan', '2026-12-01');
    const declaration = template?.steps.find((s) => s.id === 'prepare_declaration');
    expect(declaration?.anchor).toBe('closes_on');
    expect(declaration?.note?.quote).toContain(
      'sixty-seventh day before the date of a regular special district election',
    );
    expect(rules.runPlan('fire-district-board', 'nonpartisan', '2022-06-30')).toBeNull();
    const rtd = rules.runPlan('transit-board', 'nonpartisan', '2026-12-01');
    expect(rtd?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'C.R.S. 32-9-111(5)(a)',
    );
  });
});
