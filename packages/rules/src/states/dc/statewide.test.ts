// The District of Columbia's statewide family part, run alone on the District's legal holidays: the
// Board of Elections' published calendars of 2024 and 2026 and the 2022 statute cases through the
// shared fixture checker, and cases whose expected dates are worked by hand from D.C. Code
// §§ 1-123, 1-1001.08, 1-1001.10, 1-1021.01 and 28-2701, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DC_STATEWIDE_FIXTURES,
  DC_STATEWIDE_STATUTE_CASES,
} from '../../__fixtures__/dc/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { dcHolidays } from './holidays.ts';
import {
  DC_ATTORNEY_GENERAL,
  DC_COUNCIL_AT_LARGE,
  DC_COUNCIL_CHAIR,
  DC_COUNCIL_WARD,
  DC_DELEGATE,
  DC_MAYOR,
  DC_NONE,
  DC_NO_SENATE,
  DC_PARTISAN,
  DC_PENSION_BOARD,
  DC_RUN_PLAN_OFFICE_TYPES,
  DC_SHADOW,
  DC_SHADOW_REPRESENTATIVE,
  dcPrimaryDate,
  dcStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('DC', dcStatewidePart, dcHolidays);

/** The Board's 2024 and 2026 calendars are the published years in reach (D-967). */
const PUBLISHED_YEARS = [2024, 2026] as const;
const AWAITED =
  "The Board of Elections' calendars of important dates and deadlines for the June 21, 2022 primary and the November 8, 2022 general, no longer published on dcboe.org; each replaces the 2022 statute cases when a copy is read from the Board's own host.";

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'dc.dc_partisan.party_primary',
    trackSet: DC_PARTISAN,
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      // The 115th day before 16 June 2026 is Saturday 21 February; the calendar prints Monday the
      // 23rd as the first filing day (§ 1-1001.08(i)(4) and § 1-1021.01).
      roll: {
        caseId: 'dc-statewide-2026-primary-council-ward',
        field: 'opensOn',
        unrolled: '2026-02-21',
        direction: 'next_business_day',
      },
      reason:
        'The Board removes each past year from its elections page, so its 2024 and 2026 calendars are the published years in reach; the 2022 statute case is worked by hand from § 1-1001.08(i). The first filing day, the 115th day before a primary on a Tuesday, is always a Saturday and moves to the Monday after (2024: 12 February; 2026: 23 February).',
    },
  },
  {
    id: 'dc.dc_partisan.independent',
    trackSet: DC_PARTISAN,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          '§ 1-1001.08(j)(1): the 90th day before a general on the Tuesday after the first Monday of November (2 to 8 November) is a Wednesday, 4 to 10 August. No legal holiday of § 28-2701 falls in August: Independence Day is 4 July and Labor Day the first Monday of September.',
      },
      reason:
        'The Board removes each past year from its elections page, so its 2024 and 2026 calendars are the published years in reach; the 2022 statute case is worked by hand from § 1-1001.08(j)(1). The 90th day before the general is a Wednesday in early August, never a holiday.',
    },
  },
  {
    id: 'dc.dc_partisan.write_in',
    trackSet: DC_PARTISAN,
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      // The third day after 16 June 2026 is Friday 19 June, Juneteenth; the calendar prints Monday
      // 22 June (§ 1-1001.08(r)(2) and § 1-1021.01).
      roll: {
        caseId: 'dc-statewide-2026-primary-council-ward',
        field: 'closesOn',
        unrolled: '2026-06-19',
        direction: 'next_business_day',
      },
      reason:
        'The Board removes each past year from its elections page, so its 2024 and 2026 calendars are the published years in reach; the 2022 statute cases are worked by hand from D.C. Law 23-192. The declaration is due on the third day after a primary and the seventh after a general; Juneteenth 2026 moves the primary one to Monday 22 June.',
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'DC',
    rules,
    fixtures: [...DC_STATEWIDE_FIXTURES, ...DC_STATEWIDE_STATUTE_CASES],
    declaredRules,
    // The Board of Elections' host and the Council's law library.
    officialHosts: ['dcboe.org', 'www.dcboe.org', 'code.dccouncil.gov'],
    // Every partisan office of the family is nominated at a party primary or by a general election
    // nominating petition; the United States Senate has no seat for the District.
    partisanOfficeTypes: [
      'state-senate',
      'mayor',
      'attorney-general',
      'us-house',
      'statewide-executive-other',
    ],
    partyPrimaryExempt: false,
  });
});

function office(
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null = null,
  trackSet: string = DC_PARTISAN,
): OfficeRef {
  return {
    state: 'DC',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule,
    trackSet,
    staggerGroup,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const WARD_A = office('state-senate', DC_COUNCIL_WARD, 'A');
const WARD_B = office('state-senate', DC_COUNCIL_WARD, 'B');
const AT_LARGE = office('state-senate', DC_COUNCIL_AT_LARGE);
const CHAIR = office('state-senate', DC_COUNCIL_CHAIR);
const ATTORNEY_GENERAL = office('attorney-general', DC_ATTORNEY_GENERAL);
const DELEGATE = office('us-house', DC_DELEGATE);
const SHADOW_SENATORS = office('statewide-executive-other', DC_SHADOW);
const SHADOW_REPRESENTATIVE = office('statewide-executive-other', DC_SHADOW_REPRESENTATIVE);
const SENATE = office('us-senate', DC_NO_SENATE, null, DC_NONE);
const PENSION = office('pension-board', DC_PENSION_BOARD, null, DC_NONE);

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const dates = (t: TrackOut) => ({
  opensOn: t.opensOn?.value ?? null,
  petitionOpens: t.petitionOpens?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
});

const years = (o: OfficeRef, from: number, to: number): readonly string[] => {
  const out: string[] = [];
  for (let year = from; year <= to; year += 1) {
    for (const c of rules.contests({ office: o, year })) {
      out.push(`${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
    }
  }
  return out;
};

const generals = (o: OfficeRef, from: number, to: number): readonly string[] =>
  years(o, from, to)
    .filter((c) => c.endsWith('general'))
    .map((c) => c.slice(0, 4));

describe('DC statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...dcStatewidePart.schedules, ...dcStatewidePart.trackSets]) {
      expect(id).toMatch(/^dc_[a-z0-9_]+$/);
    }
    expect(dcStatewidePart.family).toBe('statewide');
    expect(dcStatewidePart.trackSets).toEqual(['dc_partisan', 'dc_none']);
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = dcHolidays(2026);
      expect(calendar.state).toBe('DC');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('D.C. Code § 28-2701');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/code\.dccouncil\.gov\//);
      }
      // 2026: Emancipation Day is Thursday 16 April; the 4th of July is a Saturday, observed on
      // Friday 3 July; Juneteenth is Friday 19 June. The 2026 calendars print each office closing.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-04-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // A Sunday holiday is observed on the Monday after: Emancipation Day 2023, New Year's Day
      // 2023. The inauguration (20 January 2025, a Monday) is a holiday every fourth year.
      const of2023 = dcHolidays(2023).holidays.map((h) => h.date);
      expect(of2023).toContain('2023-04-17');
      expect(of2023).toContain('2023-01-02');
      expect(dcHolidays(2025).holidays.map((h) => h.name)).toContain('Inauguration Day');
      expect(dcHolidays(2026).holidays.map((h) => h.name)).not.toContain('Inauguration Day');
      // Juneteenth is a holiday from D.C. Law 24-147 (12 July 2022): not in 2022, whose holidays
      // before that day cite the text the law amended.
      const of2022 = dcHolidays(2022).holidays;
      expect(of2022.map((h) => h.name)).not.toContain('Juneteenth National Independence Day');
      expect(of2022.find((h) => h.name === 'Memorial Day')?.citation.citation).toBe(
        'D.C. Code § 28-2701 (before D.C. Law 24-147, § 133(a))',
      );
      expect(of2022.find((h) => h.name === 'Labor Day')?.citation.citation).toBe(
        'D.C. Code § 28-2701',
      );
      expect(() => dcHolidays(2020)).toThrow(RangeError);
    });
  });

  it('ward seats follow the stagger', async () => {
    await eachZone(() => {
      // Wards 1, 3, 5 and 6 in each non-presidential year, wards 2, 4, 7 and 8 in each presidential
      // year (the Board's ballot access page); 2025 and 2027 elect none.
      expect(generals(WARD_A, 2024, 2027)).toEqual(['2026']);
      expect(generals(WARD_B, 2024, 2027)).toEqual(['2024']);
      expect(generals(office('state-senate', DC_COUNCIL_WARD), 2024, 2027)).toEqual([
        '2024',
        '2026',
      ]);
      expect(years(WARD_A, 2025, 2025)).toEqual([]);
      // The primary is the 1st Tuesday in June in a presidential year and the 3rd otherwise
      // (§ 1-1001.10(a)(3)(B)); one per party the Board found eligible.
      expect(years(WARD_B, 2024, 2024)).toEqual([
        '2024-06-04 primary d_c_statehood_green',
        '2024-06-04 primary democratic',
        '2024-06-04 primary republican',
        '2024-11-05 general',
      ]);
      expect(years(WARD_A, 2022, 2022)).toEqual([
        '2022-06-21 primary d_c_statehood_green',
        '2022-06-21 primary democratic',
        '2022-06-21 primary libertarian',
        '2022-06-21 primary republican',
        '2022-11-08 general',
      ]);
      expect([dcPrimaryDate(2024), dcPrimaryDate(2026), dcPrimaryDate(2030)]).toEqual([
        '2024-06-04',
        '2026-06-16',
        '2030-06-18',
      ]);
      expect(() => rules.contests({ office: WARD_A, year: 2021 })).toThrow(RangeError);
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // The Chairman and the Attorney General: 2018 and every fourth year (§ 1-1001.10(a)(3)(C)).
      expect(generals(CHAIR, 2022, 2031)).toEqual(['2022', '2026', '2030']);
      expect(generals(ATTORNEY_GENERAL, 2022, 2031)).toEqual(['2022', '2026', '2030']);
      expect(generals(office('mayor', DC_MAYOR), 2022, 2031)).toEqual(['2022', '2026', '2030']);
      // Two at-large seats, the Delegate and the shadow Representative every even year.
      for (const o of [AT_LARGE, DELEGATE, SHADOW_REPRESENTATIVE]) {
        expect(generals(o, 2022, 2027)).toEqual(['2022', '2024', '2026']);
      }
      // The shadow Senators: 1994 and 1996 and every sixth year after (§ 1-123(d)(2)).
      expect(generals(SHADOW_SENATORS, 2022, 2033)).toEqual(['2024', '2026', '2030', '2032']);
      expect(generals(office('statewide-executive-other', DC_SHADOW, 'A'), 2022, 2033)).toEqual([
        '2024',
        '2030',
      ]);
      const chair2026 = rules.contests({ office: CHAIR, year: 2026 });
      expect(chair2026.map((c) => c.dateCitation.citation)).toEqual([
        'D.C. Code § 1-1001.10(a)(3)(C)',
        'D.C. Code § 1-1001.10(a)(3)(C)',
        'D.C. Code § 1-1001.10(a)(3)(C)',
        'D.C. Code § 1-1001.10(a)(3)(C)',
      ]);
      expect(chair2026.every((c) => !c.electsOutright)).toBe(true);
      // The Retirement Board holds its own elections (§ 1-711(b)(2)).
      expect(years(PENSION, 2022, 2030)).toEqual([]);
    });
  });

  it('no Senate contest', async () => {
    await eachZone(() => {
      expect(years(SENATE, 2022, 2034)).toEqual([]);
      expect(rules.filingTracks({ office: SENATE, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.filingTracks({ office: PENSION, contest: general('2026-11-03') })).toEqual([]);
    });
  });

  it('the 2026 primary petition', async () => {
    await eachZone(() => {
      // 144 days before 16 June 2026 is Friday 23 January; the 115th, Saturday 21 February, moves
      // to Monday 23 February; the 90th is Wednesday 18 March, by 5:00 p.m.
      const ward = byKind(
        rules.filingTracks({ office: WARD_A, contest: primary('2026-06-16') }),
        'party_primary',
      );
      expect(dates(ward)).toEqual({
        opensOn: '2026-02-23',
        petitionOpens: '2026-01-23',
        petitionDue: '2026-03-18',
        closesOn: '2026-03-18',
        closesTime: '17:00',
      });
      expect(ward.signatures?.value).toEqual({ kind: 'fixed', count: 250 });
      expect(ward.closesOn.citation.citation).toBe('D.C. Code § 1-1001.08(i)(2)');
      expect(ward.whereToFile?.value).toBe('District of Columbia Board of Elections');
      const chair = byKind(
        rules.filingTracks({ office: CHAIR, contest: primary('2026-06-16', 'republican') }),
        'party_primary',
      );
      expect(chair.signatures?.value).toEqual({ kind: 'fixed', count: 2000 });
      expect(chair.closesOn.citation.citation).toBe('D.C. Code § 1-1001.08(i)(1)(A)');
    });
  });

  it('the general election petition', async () => {
    await eachZone(() => {
      // 144 days before 3 November 2026 is Friday 12 June; the 90th is Wednesday 5 August.
      const ward = byKind(
        rules.filingTracks({ office: WARD_A, contest: general('2026-11-03') }),
        'independent',
      );
      expect(dates(ward)).toEqual({
        opensOn: null,
        petitionOpens: '2026-06-12',
        petitionDue: '2026-08-05',
        closesOn: '2026-08-05',
        closesTime: '17:00',
      });
      expect(ward.signatures?.value).toEqual({ kind: 'fixed', count: 500 });
      const delegate = byKind(
        rules.filingTracks({ office: DELEGATE, contest: general('2026-11-03') }),
        'independent',
      );
      expect(delegate.signatures?.value).toEqual({ kind: 'fixed', count: 3000 });
      expect(
        rules
          .filingTracks({ office: DELEGATE, contest: general('2026-11-03') })
          .map((t) => t.track),
      ).toEqual(['independent', 'write_in']);
    });
  });

  it('write-in declarations follow the election', async () => {
    await eachZone(() => {
      // 2026: the third day after the primary is Juneteenth (Friday 19 June), so Monday 22 June;
      // the seventh after the general is Tuesday 10 November.
      const p = byKind(
        rules.filingTracks({ office: WARD_A, contest: primary('2026-06-16') }),
        'write_in',
      );
      expect([p.closesOn.value, p.closesTime?.value]).toEqual(['2026-06-22', '17:00']);
      expect(p.closesOn.citation.citation).toBe('D.C. Code § 1-1001.08(r)(2)');
      const g = byKind(
        rules.filingTracks({ office: WARD_A, contest: general('2026-11-03') }),
        'write_in',
      );
      expect([g.closesOn.value, g.closesTime?.value]).toEqual(['2026-11-10', '17:00']);
      // 2022, before D.C. Law 24-342: 4:45 p.m., Friday 24 June and Tuesday 15 November.
      const p2022 = byKind(
        rules.filingTracks({ office: WARD_A, contest: primary('2022-06-21') }),
        'write_in',
      );
      expect([p2022.closesOn.value, p2022.closesTime?.value]).toEqual(['2022-06-24', '16:45']);
      expect(p2022.closesTime?.citation.citation).toBe(
        'D.C. Code § 1-1001.08(r)(2) (D.C. Law 24-342, § 2(f)(7)(A))',
      );
      const g2022 = byKind(
        rules.filingTracks({ office: WARD_A, contest: general('2022-11-08') }),
        'write_in',
      );
      expect([g2022.closesOn.value, g2022.closesTime?.value]).toEqual(['2022-11-15', '16:45']);
      expect(g2022.signatures).toBeNull();
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const offices = [WARD_A, WARD_B, AT_LARGE, CHAIR, ATTORNEY_GENERAL, DELEGATE];
      for (const o of [...offices, SHADOW_SENATORS, SHADOW_REPRESENTATIVE]) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = rules.filingTracks({ office: o, contest }).map((t) => t.track);
            expect(new Set(kinds).size, `${o.schedule} ${contest.date}`).toBe(kinds.length);
          }
        }
      }
      // Another family's track set is not this part's.
      expect(
        rules.filingTracks({
          office: { ...WARD_A, trackSet: 'dc_school_nonpartisan' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('results have no computable certification date', () => {
    expect(rules.certificationDate({ office: WARD_A, contest: general('2026-11-03') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(dcStatewidePart.runPlanOfficeTypes).toEqual(DC_RUN_PLAN_OFFICE_TYPES);
    for (const type of DC_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'DC');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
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
      expect(rules.runPlan(type, 'nonpartisan', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('mayor', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // D-380: every fixture date is a published one or a statute case of 2022; the District's
    // data/wave-dates.yaml row is computed from the statute, so no date after 2026 appears.
    for (const fixture of [...DC_STATEWIDE_FIXTURES, ...DC_STATEWIDE_STATUTE_CASES]) {
      const text = JSON.stringify(fixture);
      expect(text).not.toMatch(/20(2[789]|[3-9]\d)-\d\d-\d\d/);
    }
  });
});
