// Maine's statewide family part, run alone on Maine's legal holidays: the published calendars of
// 2022, 2024 and 2026 through the shared fixture checker, and cases whose expected dates are worked
// by hand from 21-A M.R.S. §§ 6, 335, 339, 354, 722 and 722-A, Me. Const. art. II, § 4 and the
// holidays of 4 M.R.S. § 1051, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ME_STATEWIDE_FIXTURES } from '../../__fixtures__/me/statewide/index.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { meHolidays } from './holidays.ts';
import {
  ME_NOMINATION,
  ME_PRIMARY_GENERAL,
  ME_RUN_PLAN_OFFICE_TYPES,
  mePrimaryDate,
  meStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('ME', meStatewidePart, meHolidays);

const NEVER_ROLLS_WRITE_IN =
  "21-A M.R.S. § 722-A: the 60th day (to 25 June 2023) before an election on a Tuesday is a Friday, 9 to 15 April before a primary on June 8 to 14, or 3 to 9 September before a general on November 2 to 8; the 70th day (from 26 June 2023) is a Tuesday, 30 March to 5 April or 24 to 30 August. No legal holiday of 4 M.R.S. § 1051 falls on those days: Patriot's Day and Labor Day are Mondays, and no other holiday is in those ranges";

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    // 15 March 2026 is a Sunday; the 2026 guide prints Monday 16 March (21-A M.R.S. § 6).
    id: 'me.me_nomination.party_primary',
    trackSet: ME_NOMINATION,
    track: 'party_primary',
    rolled: {
      caseId: 'me-statewide-2026-primary-state-house',
      field: 'closesOn',
      unrolled: '2026-03-15',
      direction: 'next_business_day',
    },
  },
  {
    // 1 June 2024 is a Saturday; the 2024 guide prints Monday 3 June (21-A M.R.S. § 6).
    id: 'me.me_nomination.independent',
    trackSet: ME_NOMINATION,
    track: 'independent',
    rolled: {
      caseId: 'me-statewide-2024-general-state-house',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_nomination.write_in',
    trackSet: ME_NOMINATION,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_WRITE_IN },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'ME',
    rules,
    fixtures: ME_STATEWIDE_FIXTURES,
    declaredRules,
    // The Legislature's statute host, and its law library, which keeps the Secretary of State's
    // candidate's guides.
    officialHosts: ['legislature.maine.gov', 'lldc.mainelegislature.org'],
    // Every office of the family is nominated at the party primaries or by a non-party petition.
    partisanOfficeTypes: ['governor', 'us-senate', 'us-house', 'state-senate', 'state-house'],
    partyPrimaryExempt: false,
  });
});

function office(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'ME',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: ME_PRIMARY_GENERAL,
    trackSet: ME_NOMINATION,
    staggerGroup: null,
    termYears: officeTypeId === 'governor' ? 4 : 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = office('state-house');
const GOVERNOR = office('governor');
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
  petitionOpens: t.petitionOpens?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
});

describe('ME statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...meStatewidePart.schedules, ...meStatewidePart.trackSets]) {
      expect(id).toMatch(/^me_[a-z0-9_]+$/);
    }
    expect(meStatewidePart.schedules).toEqual(['me_primary_general']);
    expect(meStatewidePart.trackSets).toEqual(['me_nomination']);
    expect(meStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = meHolidays(2026);
      expect(calendar.state).toBe('ME');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('4 M.R.S. § 1051');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/legislature\.maine\.gov\//);
      }
      // 2026: Patriot's Day is the 3rd Monday in April (20th), Memorial Day the last Monday in May
      // (25th), Indigenous Peoples Day the 2nd Monday in October (12th); no holiday falls on a
      // Sunday, so none moves.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-04-20',
        '2026-05-25',
        '2026-06-19',
        '2026-07-04',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-12-25',
      ]);
      // A Sunday holiday is observed on the Monday following and a Saturday one is not moved: New
      // Year's Day 2023 and Juneteenth 2022 are Sundays; the 4th of July 2026 is a Saturday.
      expect(meHolidays(2023).holidays[0]?.date).toBe('2023-01-02');
      expect(meHolidays(2022).holidays.find((h) => h.name === 'Juneteenth')?.date).toBe(
        '2022-06-20',
      );
      // 2021: Juneteenth (Saturday 19 June) came before PL 2021, c. 140 took effect on 18 October,
      // so it is not a holiday that year; Christmas 2021 falls under that chapter's text, Patriot's
      // Day 2021 under c. 293's. Patriot's Day 2022 (18 April) is before c. 676 took effect on 2 May.
      const of2021 = meHolidays(2021).holidays;
      expect(of2021.map((h) => h.date)).toEqual([
        '2021-01-01',
        '2021-01-18',
        '2021-02-15',
        '2021-04-19',
        '2021-05-31',
        '2021-07-05',
        '2021-09-06',
        '2021-10-11',
        '2021-11-11',
        '2021-12-25',
      ]);
      const citationOf = (year: number, name: string) =>
        meHolidays(year).holidays.find((h) => h.name === name)?.citation.citation;
      expect(citationOf(2021, "Patriot's Day")).toBe(
        '4 M.R.S. § 1051 (PL 2021, c. 293, Pt. A, § 1)',
      );
      expect(citationOf(2021, 'Christmas Day')).toBe('4 M.R.S. § 1051 (PL 2021, c. 140, § 1)');
      expect(citationOf(2022, "Patriot's Day")).toBe('4 M.R.S. § 1051 (PL 2021, c. 140, § 1)');
      expect(citationOf(2022, 'Memorial Day')).toBe('4 M.R.S. § 1051');
      expect(() => meHolidays(2020)).toThrow(RangeError);
    });
  });

  it('elections follow the schedule', async () => {
    await eachZone(() => {
      // The general is the Tuesday following the first Monday of November of each even year; the
      // primary, the 2nd Tuesday of June, is one contest per party the year's guide lists as
      // qualified (2024: no Libertarian Party). A year after the last guide keeps its list.
      const of = (year: number) =>
        rules
          .contests({ office: GOVERNOR, year })
          .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
      expect(of(2022)).toEqual([
        '2022-06-14 primary democratic',
        '2022-06-14 primary green_independent',
        '2022-06-14 primary libertarian',
        '2022-06-14 primary republican',
        '2022-11-08 general',
      ]);
      expect(of(2024)).toEqual([
        '2024-06-11 primary democratic',
        '2024-06-11 primary green_independent',
        '2024-06-11 primary republican',
        '2024-11-05 general',
      ]);
      expect(of(2030)).toEqual([
        '2030-06-11 primary democratic',
        '2030-06-11 primary green_independent',
        '2030-06-11 primary libertarian',
        '2030-06-11 primary republican',
        '2030-11-05 general',
      ]);
      expect(of(2025)).toEqual([]);
      expect(of(2027)).toEqual([]);
      const contests2026 = rules.contests({ office: GOVERNOR, year: 2026 });
      expect(contests2026.map((c) => c.dateCitation.citation)).toEqual([
        '21-A M.R.S. § 339',
        '21-A M.R.S. § 339',
        '21-A M.R.S. § 339',
        '21-A M.R.S. § 339',
        'Me. Const. art. II, § 4',
      ]);
      expect(contests2026.every((c) => !c.electsOutright)).toBe(true);
      expect(() => rules.contests({ office: GOVERNOR, year: 2020 })).toThrow(RangeError);
      // The 2nd Tuesday of June.
      expect([mePrimaryDate(2022), mePrimaryDate(2024), mePrimaryDate(2026)]).toEqual([
        '2022-06-14',
        '2024-06-11',
        '2026-06-09',
      ]);
      // Another family's schedule is not this part's.
      expect(
        rules.contests({ office: { ...GOVERNOR, schedule: 'me_county_x' }, year: 2026 }),
      ).toEqual([]);
    });
  });

  it('the 2026 party petition deadline', async () => {
    await eachZone(() => {
      // March 15, 2026 is a Sunday: the petition is filed on Monday the 16th (§ 6), before 5 p.m.
      const tracks = rules.filingTracks({ office: HOUSE, contest: primary('2026-06-09') });
      const party = byKind(tracks, 'party_primary');
      expect(dates(party)).toEqual({
        petitionOpens: '2026-01-01',
        petitionDue: '2026-03-16',
        closesOn: '2026-03-16',
        closesTime: '17:00',
      });
      expect(party.signatures?.value).toEqual({ kind: 'range', min: 25, max: 40 });
      expect(party.signatures?.citation.citation).toBe('21-A M.R.S. § 335(5)(G)');
      expect(party.closesOn.citation.citation).toBe('21-A M.R.S. § 335(8)');
      expect(party.whereToFile?.value).toBe('Secretary of State');
      expect(party.withdrawalDeadline?.value).toBe('2026-03-31');
      expect(party.withdrawalDeadline?.citation.citation).toBe('21-A M.R.S. § 371(4)');
      expect(byKind(tracks, 'write_in').signatures?.value).toEqual({ kind: 'none' });
      // 2024: March 15 is a Friday; 2022: a Tuesday. Neither moves.
      for (const [contest, closes] of [
        ['2024-06-11', '2024-03-15'],
        ['2022-06-14', '2022-03-15'],
      ] as const) {
        const t = byKind(
          rules.filingTracks({ office: HOUSE, contest: primary(contest) }),
          'party_primary',
        );
        expect(t.closesOn.value, contest).toBe(closes);
      }
    });
  });

  it('the 2026 non-party petition deadline', async () => {
    await eachZone(() => {
      // June 1, 2026 is a Monday. May 25, 2026, the day petitions reach the registrar, is
      // Memorial Day (the last Monday in May), so it moves to Tuesday the 26th.
      const tracks = rules.filingTracks({ office: HOUSE, contest: general('2026-11-03') });
      const independent = byKind(tracks, 'independent');
      expect(dates(independent)).toEqual({
        petitionOpens: '2026-01-01',
        petitionDue: '2026-05-26',
        closesOn: '2026-06-01',
        closesTime: '17:00',
      });
      expect(independent.signatures?.value).toEqual({ kind: 'range', min: 50, max: 80 });
      expect(independent.withdrawalDeadline?.value).toBe('2026-08-25');
      expect(independent.withdrawalDeadline?.citation.citation).toBe('21-A M.R.S. § 374-A(3)(A)');
      expect(byKind(tracks, 'write_in').signatures?.value).toEqual({ kind: 'none' });
      // 2024: June 1 is a Saturday (filed Monday June 3); May 25 a Saturday, and Monday May 27 is
      // Memorial Day, so the petitions reach the registrar on Tuesday May 28.
      const t2024 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2024-11-05') }),
        'independent',
      );
      expect([t2024.petitionDue?.value, t2024.closesOn.value]).toEqual([
        '2024-05-28',
        '2024-06-03',
      ]);
      // A party's nominee files nothing for the general.
      expect(tracks.map((t) => t.track)).toEqual(['independent', 'write_in']);
    });
  });

  it('write-in declarations are a track', async () => {
    await eachZone(() => {
      // The 70th day before 3 November 2026 is Tuesday 25 August; before 9 June 2026, Tuesday
      // 31 March. Neither is a holiday.
      const general2026 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2026-11-03') }),
        'write_in',
      );
      expect(dates(general2026)).toEqual({
        petitionOpens: null,
        petitionDue: null,
        closesOn: '2026-08-25',
        closesTime: '17:00',
      });
      expect(general2026.closesOn.citation.citation).toBe('21-A M.R.S. § 722-A(1)');
      expect(general2026.signatures?.value).toEqual({ kind: 'none' });
      const primary2026 = byKind(
        rules.filingTracks({ office: HOUSE, contest: primary('2026-06-09') }),
        'write_in',
      );
      expect(primary2026.closesOn.value).toBe('2026-03-31');
      // The 70-day text applies from 26 June 2023: 27 August 2024 before 5 November 2024. Before
      // it, the 60th day: Friday 9 September 2022 before 8 November 2022, and Friday 15 April 2022
      // before the 14 June 2022 primary.
      const general2024 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2024-11-05') }),
        'write_in',
      );
      expect(general2024.closesOn.value).toBe('2024-08-27');
      expect(general2024.closesOn.citation.validFrom).toBe('2023-06-26');
      const general2022 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2022-11-08') }),
        'write_in',
      );
      expect(general2022.closesOn.value).toBe('2022-09-09');
      expect(general2022.closesOn.citation.citation).toBe(
        '21-A M.R.S. § 722-A (PL 2015, c. 447, § 26)',
      );
      expect(general2022.closesOn.citation.validTo).toBe('2023-06-25');
      expect(
        byKind(rules.filingTracks({ office: HOUSE, contest: primary('2022-06-14') }), 'write_in')
          .closesOn.value,
      ).toBe('2022-04-15');
    });
  });

  it('the signature range is a range', async () => {
    await eachZone(() => {
      const party = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: primary('2026-06-09') }),
        'party_primary',
      );
      const independent = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: general('2026-11-03') }),
        'independent',
      );
      expect(party.signatures?.value).toEqual({ kind: 'range', min: 2000, max: 2500 });
      expect(independent.signatures?.value).toEqual({ kind: 'range', min: 4000, max: 5000 });
      // A statutory range asks for its minimum.
      expect(
        [party, independent].map(
          (t) => t.signatures && evaluateSignatures(t.signatures.value, { office: GOVERNOR }),
        ),
      ).toEqual([2000, 4000]);
      const ranges = (type: string) => {
        const o = office(type);
        return [
          byKind(rules.filingTracks({ office: o, contest: primary('2026-06-09') }), 'party_primary')
            .signatures?.value,
          byKind(rules.filingTracks({ office: o, contest: general('2026-11-03') }), 'independent')
            .signatures?.value,
        ];
      };
      expect(ranges('state-senate')).toEqual([
        { kind: 'range', min: 100, max: 150 },
        { kind: 'range', min: 200, max: 300 },
      ]);
      expect(ranges('us-senate')).toEqual([
        { kind: 'range', min: 2000, max: 2500 },
        { kind: 'range', min: 4000, max: 5000 },
      ]);
      expect(ranges('us-house')).toEqual([
        { kind: 'range', min: 1000, max: 1250 },
        { kind: 'range', min: 2000, max: 2500 },
      ]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const type of ['governor', 'state-senate', 'state-house', 'us-senate', 'us-house']) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of [
            primary(mePrimaryDate(year)),
            primary(mePrimaryDate(year), 'republican'),
            ...rules.contests({ office: office(type), year }),
          ]) {
            const kinds = rules.filingTracks({ office: office(type), contest }).map((t) => t.track);
            expect(new Set(kinds).size, `${type} ${contest.date}`).toBe(kinds.length);
          }
        }
      }
      // Another family's track set is not this part's.
      expect(
        rules.filingTracks({
          office: { ...HOUSE, trackSet: 'me_county_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('results are final with the tabulation', async () => {
    await eachZone(() => {
      // Within 20 days: 23 November 2026 (a Monday) and 29 June 2026 (a Monday).
      const g = rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') });
      expect(g?.value).toBe('2026-11-23');
      expect(g?.citation.citation).toBe('21-A M.R.S. § 722');
      expect(
        rules.certificationDate({ office: HOUSE, contest: primary('2026-06-09') })?.value,
      ).toBe('2026-06-29');
      // 2024: 20 days after 5 November is Monday 25 November.
      expect(
        rules.certificationDate({ office: HOUSE, contest: general('2024-11-05') })?.value,
      ).toBe('2024-11-25');
    });
  });

  it('run plans pass the shared check', () => {
    expect(meStatewidePart.runPlanOfficeTypes).toEqual(ME_RUN_PLAN_OFFICE_TYPES);
    for (const type of ME_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'ME');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', null],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            '21-A M.R.S. § 1013-A(1)(A)',
          );
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });
});
