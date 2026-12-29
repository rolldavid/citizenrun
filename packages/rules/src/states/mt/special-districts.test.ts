// Montana's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 13-1-502, 13-1-504, 20-20-105,
// 76-15-304 and 1-1-307.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MT_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/mt/special-districts/index.ts';
import {
  CONSERVATION_SUPERVISOR,
  FIRE_DISTRICT_TRUSTEE,
  RESORT_AREA_DIRECTOR,
  WATER_SEWER_DIRECTOR,
} from '../../__fixtures__/mt/special-districts/offices.ts';
import { SUNDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
  MT_DISTRICT_CONSERVATION,
  MT_DISTRICT_MAY,
  mtSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('MT', mtSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mt.mt_district_may.nonpartisan',
    trackSet: MT_DISTRICT_MAY,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        "The May election is a Tuesday from May 2 to May 8 (20-20-105). Before Chapter 643 of 2025 the window opened 145 days before (a Thursday, December 8 to 14) and closed 85 days before (a Monday, February 6 to 12); since, 105 days before (a Tuesday, January 17 to 23) and 90 days before (a Wednesday, January 31 to February 6). No holiday of 1-1-216 or of the federal list falls on those weekdays in those ranges: Martin Luther King Jr. Day and Presidents' Day are Mondays from January 15 and February 15, and New Year's Day is observed no later than January 2",
    },
  },
  {
    id: 'mt.mt_district_may.write_in',
    trackSet: MT_DISTRICT_MAY,
    track: 'write_in',
    rolled: {
      caseId: 'mt-2025-may-resortAreaDirector',
      field: 'closesOn',
      unrolled: '2025-03-02',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_district_conservation.nonpartisan',
    trackSet: MT_DISTRICT_CONSERVATION,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window opens 105 days (a Tuesday, February 17 to 23) and closes 90 days (a Wednesday, March 4 to 10) before the June primary, a Tuesday from June 2 to 8; Presidents Day is a Monday and no other holiday of 1-1-216 or of the federal list falls on those days.',
    },
    years: {
      newRegime: true,
      since: '2025-05-12',
      statute: {
        citation: 'MCA 13-1-502(1)',
        sourceUrl:
          'https://mca.legmt.gov/bills/mca/title_0130/chapter_0010/part_0050/section_0020/0130-0010-0050-0020.html',
        quote:
          'the candidate filing deadline for election to a special purpose district office is no sooner than 105 days and no later than 90 days before the election.',
        validFrom: '2025-05-12',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        "Chapter 643 of 2025 set the 105-to-90-day window; the supervisors first file under it for the 2026 general, fixtured from Lake County's 2026 notice.",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MT',
  rules,
  fixtures: MT_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['legmt.gov', 'beaverheadcountymt.gov', 'lakemt.gov'],
  // No section read makes a district board election partisan; none is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRUSTEE: OfficeRef = fixtureOffice('MT', FIRE_DISTRICT_TRUSTEE, 'hand');
const DIRECTOR: OfficeRef = fixtureOffice('MT', WATER_SEWER_DIRECTOR, 'hand');
const RESORT: OfficeRef = fixtureOffice('MT', RESORT_AREA_DIRECTOR, 'hand');
const SUPERVISOR: OfficeRef = fixtureOffice('MT', CONSERVATION_SUPERVISOR, 'hand');

function may(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('MT special-district rules', () => {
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
    const ids = [...mtSpecialDistrictsPart.schedules, ...mtSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      MT_DISTRICT_MAY,
      MT_DISTRICT_CONSERVATION,
      MT_DISTRICT_MAY,
      MT_DISTRICT_CONSERVATION,
    ]);
    for (const id of ids) {
      expect(id.startsWith('mt_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MT_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('MT', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        // The May boards have a declaration and a write-in track; the conservation supervisors a
        // declaration only (no write-in deadline for them is stated in the sections read).
        const expected =
          fixtureCase.office.trackSet === MT_DISTRICT_CONSERVATION
            ? ['nonpartisan']
            : ['nonpartisan', 'write_in'];
        expect(kinds, fixtureCase.id).toEqual(expected);
      }
    }
  });

  it('the special purpose district election is the regular school election day', () => {
    // 20-20-105(1): the first Monday in May 2027 is the 3rd, so the election is Tuesday 4 May;
    // in 2030 the first Monday is the 6th, so Tuesday 7 May. One contest every year.
    expect(rules.contests({ office: TRUSTEE, year: 2027 })).toMatchObject([
      { date: '2027-05-04', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: RESORT, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-05-07',
    ]);
    expect(weekdayOf('2030-05-07')).toBe(TUESDAY);
    expect(rules.contests({ office: DIRECTOR, year: 2029 })[0]?.dateCitation.citation).toBe(
      'MCA 13-1-504(1)',
    );
  });

  it('the filing window follows the version of 13-1-502 in force', () => {
    // 2027: May 4. 105 days before is Tuesday 19 January, 90 days before Wednesday 3 February.
    const [declaration, writeIn] = rules.filingTracks({
      office: DIRECTOR,
      contest: may('2027-05-04'),
    });
    expect(declaration?.opensOn?.value).toBe('2027-01-19');
    expect(declaration?.closesOn.value).toBe('2027-02-03');
    expect(weekdayOf('2027-02-03')).toBe(WEDNESDAY);
    expect(declaration?.withdrawalDeadline?.value).toBe('2027-02-03');
    expect(declaration?.closesTime).toBeNull();
    expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
    expect(declaration?.closesOn.citation.quote).toContain('no sooner than 105 days');
    expect(writeIn?.closesOn.value).toBe('2027-02-03');
    expect(writeIn?.closesTime?.value).toBe('17:00');
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn?.closesOn.citation.quote).toContain('90th day');
    // 2024, before Chapter 643: 145 and 85 days; the 65th day, Sunday 3 March, moves to Monday.
    const [old, oldWriteIn] = rules.filingTracks({ office: DIRECTOR, contest: may('2024-05-07') });
    expect(old?.opensOn?.value).toBe('2023-12-14');
    expect(old?.closesOn.value).toBe('2024-02-12');
    expect(old?.closesOn.citation.validTo).toBe('2025-05-11');
    expect(weekdayOf('2024-03-03')).toBe(SUNDAY);
    expect(oldWriteIn?.closesOn.value).toBe('2024-03-04');
    expect(oldWriteIn?.closesOn.citation.quote).toContain('65th day');
  });

  it('each board files with the election administrator its own section names', () => {
    const where = (office: OfficeRef) =>
      rules.filingTracks({ office, contest: may('2026-05-05') })[0]?.whereToFile?.citation.citation;
    expect(where(TRUSTEE)).toBe('MCA 7-33-2106(5)');
    expect(where(DIRECTOR)).toBe('MCA 7-13-2241(1)');
    expect(where(RESORT)).toBe('MCA 7-6-1544(2)');
    expect(
      where({
        ...TRUSTEE,
        templateKey: 'hospital-district-board',
        officeTypeId: 'hospital-district-board',
      }),
    ).toBe('MCA 7-34-2117(1)');
  });

  it('canvass closes within 14 days after the election (MCA 13-15-401(1))', () => {
    expect(rules.certificationDate({ office: TRUSTEE, contest: may('2026-05-05') })).toMatchObject({
      value: '2026-05-19',
      citation: { citation: 'MCA 13-15-401(1)' },
    });
    expect(
      rules.certificationDate({
        office: SUPERVISOR,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-11-17');
  });

  it('an election the code may cancel by acclamation still has its contest', () => {
    // 13-1-502(4) cancels the ballot, not the filing: the contest and its deadlines stay.
    expect(rules.contests({ office: TRUSTEE, year: 2026 })).toHaveLength(1);
    expect(rules.filingTracks({ office: TRUSTEE, contest: may('2026-05-05') })).toHaveLength(2);
  });

  it('conservation supervisors are elected at the general election of each even year', () => {
    // 76-15-304(1) and 13-1-104(1): 2026's first Monday in November is the 2nd, so Tuesday 3 November.
    expect(rules.contests({ office: SUPERVISOR, year: 2026 })).toMatchObject([
      { date: '2026-11-03', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: SUPERVISOR, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: SUPERVISOR, year: 2028 })[0]?.dateCitation.citation).toBe(
      'MCA 76-15-304(1)',
    );
    // From Chapter 643 they file in the primary's window (13-1-502(1), (2), as the Secretary of
    // State's 2026 calendar applies it): 105 and 90 days before the June primary. 2028: the primary
    // is Tuesday 6 June, so Tuesday 22 February to Wednesday 8 March (a leap year). Before Chapter
    // 643, no window is written.
    const track = (date: string) =>
      rules
        .filingTracks({ office: SUPERVISOR, contest: { date, kind: 'general', party: null } })
        .map((t) => [t.track, t.opensOn?.value, t.closesOn.value, t.withdrawalDeadline?.value]);
    expect(track('2026-11-03')).toEqual([
      ['nonpartisan', '2026-02-17', '2026-03-04', '2026-03-04'],
    ]);
    expect(
      rules.filingTracks({
        office: SUPERVISOR,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })[0]?.closesTime?.value,
    ).toBe('17:00');
    expect(track('2028-11-07')).toEqual([
      ['nonpartisan', '2028-02-22', '2028-03-08', '2028-03-08'],
    ]);
    expect(track('2024-11-05')).toEqual([]);
  });

  it('no track for another contest kind', () => {
    expect(
      rules.filingTracks({
        office: TRUSTEE,
        contest: { date: '2026-06-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    for (const on of ['2025-01-06', '2026-01-05']) {
      for (const officeTypeId of mtSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'MT');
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
            const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
            expect(declaration?.note?.quote).toContain(on < '2025-05-12' ? '145 days' : '105 days');
          }
        }
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    expect(rules.runPlan('hospital-district-board', 'nonpartisan', '2026-01-05')).not.toBeNull();
    expect(rules.runPlan('fire-district-board', null, '2021-12-31')).toBeNull();
  });

  it('no computed 2027 or 2028 date in a fixture', () => {
    expect(JSON.stringify(MT_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2027-|2028-/);
  });
});
