// Maine's statewide family part, run alone on Maine's legal holidays. Every expected date is worked
// by hand from 21-A M.R.S. §§ 6, 335, 339, 354, 722 and 722-A, Me. Const. art. II, § 4 and the
// holidays of 4 M.R.S. § 1051, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { evaluateSignatures } from '../../evaluate.ts';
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
      expect(() => meHolidays(2021)).toThrow(RangeError);
    });
  });

  it('elections follow the schedule', async () => {
    await eachZone(() => {
      // The general is the Tuesday following the first Monday of November of each even year. No
      // party's primary is given until the qualified parties are read (the part's table is empty).
      const of = (year: number) =>
        rules.contests({ office: GOVERNOR, year }).map((c) => `${c.date} ${c.kind}`);
      expect(of(2022)).toEqual(['2022-11-08 general']);
      expect(of(2024)).toEqual(['2024-11-05 general']);
      expect(of(2026)).toEqual(['2026-11-03 general']);
      expect(of(2025)).toEqual([]);
      expect(of(2027)).toEqual([]);
      expect(rules.contests({ office: GOVERNOR, year: 2026 })[0]?.dateCitation.citation).toBe(
        'Me. Const. art. II, § 4',
      );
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
      expect(general2026.signatures).toBeNull();
      const primary2026 = byKind(
        rules.filingTracks({ office: HOUSE, contest: primary('2026-06-09') }),
        'write_in',
      );
      expect(primary2026.closesOn.value).toBe('2026-03-31');
      // The section's current text applies from 2026; the former text is not held, so 2024 has no
      // write-in track.
      expect(
        rules.filingTracks({ office: HOUSE, contest: general('2024-11-05') }).map((t) => t.track),
      ).toEqual(['independent']);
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
