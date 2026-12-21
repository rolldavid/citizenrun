// Vermont's statewide family part, run alone on Vermont's legal holidays: the published documents
// of 2020, 2022, 2024 and 2026 through the shared fixture checker, and cases whose expected dates
// are worked by hand from 17 V.S.A. §§ 2103, 2351, 2355 to 2357, 2368, 2370, 2401, 2402, 2412,
// 2472 and 2592, the Constitution and the holidays of 1 V.S.A. § 371, never read from the module's
// output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { VT_STATEWIDE_FIXTURES } from '../../__fixtures__/vt/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { vtHolidays } from './holidays.ts';
import {
  VT_PARTISAN,
  VT_PENSION_BOARD,
  VT_PRIMARY_GENERAL,
  VT_RUN_PLAN_OFFICE_TYPES,
  WRITE_IN_FROM,
  vtPrimaryDate,
  vtStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('VT', vtStatewidePart, vtHolidays);

const NEVER_ROLLS_PETITION =
  '17 V.S.A. § 2356(a): the fourth Thursday after the first Monday in May is always a Thursday from 25 to 31 May (the first Monday is 1 to 7 May, the Thursday after it 4 to 10 May, three weeks on). Of the legal holidays of 1 V.S.A. § 371(a) only Memorial Day, the last Monday in May, falls in late May, and it is a Monday, so 17 V.S.A. § 2103(13) never moves the day';
const NEVER_ROLLS_STATEMENT =
  '17 V.S.A. § 2402(d)(1)(C): the Thursday preceding the primary (the second Tuesday in August, 8 to 14 August) is 3 to 9 August. No legal holiday of 1 V.S.A. § 371(a) falls between 3 and 9 August: Independence Day is 4 July and Bennington Battle Day 16 August, so 17 V.S.A. § 2103(13) never moves the day';
const NEVER_ROLLS_WRITE_IN =
  '17 V.S.A. §§ 2370(a)(1) and 2472(b)(5)(A): the Thursday preceding the primary is 3 to 9 August, and the Thursday preceding the general election (the Tuesday after the first Monday in November, 2 to 8 November) is 28 October to 3 November. No legal holiday of 1 V.S.A. § 371(a) falls on those days (Bennington Battle Day is 16 August, Indigenous Peoples’ Day a Monday, Veterans’ Day 11 November)';

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'vt.vt_partisan.party_primary',
    trackSet: VT_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_PETITION },
  },
  {
    id: 'vt.vt_partisan.independent',
    trackSet: VT_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_STATEMENT },
  },
  {
    id: 'vt.vt_partisan.write_in',
    trackSet: VT_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_WRITE_IN },
    years: {
      newRegime: true,
      since: WRITE_IN_FROM,
      statute: {
        citation: '17 V.S.A. § 2370(a)(1) (2025, No. 70, § 9)',
        sourceUrl:
          'https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT070/ACT070%20As%20Enacted.pdf',
        quote:
          'In order to have votes listed for a write-in candidate under section 2587 of this title, not later than 5:00 p.m. on the Thursday preceding the primary election, a write-in candidate for the General Assembly, any State office, or any federal office shall complete a form of the Secretary of State’s design affirming that the candidate wants to have received votes listed under subdivision 2587(e)(3) of this title.',
        validFrom: WRITE_IN_FROM,
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        '2025, No. 70 (effective 25 June 2025) made the write-in registration a filing for the primary and the general election; the 2026 cycle is the first that has it',
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'VT',
    rules,
    fixtures: VT_STATEWIDE_FIXTURES,
    declaredRules,
    // The Secretary of State's site and file host, the General Assembly's site (which keeps an
    // earlier consent form in a committee record) and the City of Winooski's clerk.
    officialHosts: [
      'sos.vermont.gov',
      'outside.vermont.gov',
      'legislature.vermont.gov',
      'www.winooskivt.gov',
    ],
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'secretary-of-state',
      'state-treasurer',
      'attorney-general',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
    ],
    partyPrimaryExempt: false,
  });
});

function office(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'VT',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: VT_PRIMARY_GENERAL,
    trackSet: VT_PARTISAN,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = office('state-house');
const SENATE = office('state-senate');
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
  opensOn: t.opensOn?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
});

describe('VT statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...vtStatewidePart.schedules, ...vtStatewidePart.trackSets]) {
      expect(id).toMatch(/^vt_[a-z0-9_]+$/);
    }
    expect(vtStatewidePart.family).toBe('statewide');
    // The family expansion test checks that the fragment names each of them and no other.
    expect(vtStatewidePart.schedules).toEqual(['vt_primary_general', 'vt_pension_board']);
    expect(vtStatewidePart.trackSets).toEqual(['vt_partisan', 'vt_pension_board']);
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = vtHolidays(2026);
      expect(calendar.state).toBe('VT');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('1 V.S.A. § 371(a)');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/legislature\.vermont\.gov\//);
      }
      // 2026: Town Meeting Day is the first Tuesday in March (3rd), Memorial Day the last Monday
      // in May (25th), Bennington Battle Day 16 August (a Sunday, listed on its day), Thanksgiving
      // the fourth Thursday in November (26th).
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        '2026-01-01 New Year’s Day',
        '2026-01-19 Martin Luther King, Jr.’s Birthday',
        '2026-02-16 Presidents’ Day',
        '2026-03-03 Town Meeting Day',
        '2026-05-25 Memorial Day',
        '2026-06-19 Juneteenth',
        '2026-07-04 Independence Day',
        '2026-08-16 Bennington Battle Day',
        '2026-09-07 Labor Day',
        '2026-10-12 Indigenous Peoples’ Day',
        '2026-11-11 Veterans’ Day',
        '2026-11-26 Thanksgiving Day',
        '2026-12-25 Christmas Day',
      ]);
      // Juneteenth is a legal holiday from 30 May 2024; earlier days cite the text before it.
      expect(vtHolidays(2022).holidays.some((h) => h.name === 'Juneteenth')).toBe(false);
      expect(vtHolidays(2024).holidays.find((h) => h.name === 'Juneteenth')?.date).toBe(
        '2024-06-19',
      );
      expect(vtHolidays(2024).holidays[0]?.citation.validTo).toBe('2024-05-29');
      expect(() => vtHolidays(2018)).toThrow(RangeError);
    });
  });

  it('statewide offices every two years', async () => {
    await eachZone(() => {
      const of = (year: number) =>
        rules
          .contests({ office: GOVERNOR, year })
          .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
      // The second Tuesday in August and the Tuesday after the first Monday in November.
      expect(of(2024)).toEqual([
        '2024-08-13 primary democratic',
        '2024-08-13 primary progressive',
        '2024-08-13 primary republican',
        '2024-11-05 general',
      ]);
      expect(of(2026)).toEqual([
        '2026-08-11 primary democratic',
        '2026-08-11 primary progressive',
        '2026-08-11 primary republican',
        '2026-11-03 general',
      ]);
      expect(of(2025)).toEqual([]);
      expect([vtPrimaryDate(2020), vtPrimaryDate(2022), vtPrimaryDate(2028)]).toEqual([
        '2020-08-11',
        '2022-08-09',
        '2028-08-08',
      ]);
      expect(
        rules.contests({ office: GOVERNOR, year: 2026 }).map((c) => c.dateCitation.citation),
      ).toEqual([
        '17 V.S.A. § 2351',
        '17 V.S.A. § 2351',
        '17 V.S.A. § 2351',
        '17 V.S.A. § 2103(15)',
      ]);
      expect(() => rules.contests({ office: GOVERNOR, year: 2018 })).toThrow(RangeError);
    });
  });

  it('the primary petition deadline', async () => {
    await eachZone(() => {
      // 2026: the first Monday in May is the 4th; the fourth Thursday after it is 28 May. The
      // fourth Monday in April is the 27th.
      const tracks = rules.filingTracks({ office: HOUSE, contest: primary('2026-08-11') });
      expect(tracks.map((t) => t.track)).toEqual(['party_primary', 'write_in']);
      const party = byKind(tracks, 'party_primary');
      expect(dates(party)).toEqual({
        opensOn: '2026-04-27',
        petitionDue: '2026-05-28',
        closesOn: '2026-05-28',
        closesTime: '17:00',
      });
      expect(party.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      expect(party.whereToFile?.value).toBe('Representative district clerk');
      expect(party.closesOn.citation.citation).toBe('17 V.S.A. § 2356(a)');
      // 2024: the first Monday in May is the 6th, so 30 May; 2022: the 2nd, so 26 May.
      expect(
        byKind(
          rules.filingTracks({ office: HOUSE, contest: primary('2024-08-13') }),
          'party_primary',
        ).closesOn.value,
      ).toBe('2024-05-30');
      expect(
        byKind(
          rules.filingTracks({ office: SENATE, contest: primary('2022-08-09') }),
          'party_primary',
        ).signatures?.value,
      ).toEqual({ kind: 'fixed', count: 100 });
      const governor = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: primary('2026-08-11', 'progressive') }),
        'party_primary',
      );
      expect([governor.signatures?.value, governor.whereToFile?.value]).toEqual([
        { kind: 'fixed', count: 500 },
        'Secretary of State',
      ]);
    });
  });

  it('the independent candidate deadline', async () => {
    await eachZone(() => {
      // 2026: the Thursday before the 11 August primary is 6 August; the tenth day after the
      // primary is Friday 21 August.
      const tracks = rules.filingTracks({ office: SENATE, contest: general('2026-11-03') });
      expect(tracks.map((t) => t.track)).toEqual(['independent', 'write_in']);
      const independent = byKind(tracks, 'independent');
      expect(dates(independent)).toEqual({
        opensOn: '2026-04-27',
        petitionDue: '2026-08-06',
        closesOn: '2026-08-06',
        closesTime: '17:00',
      });
      expect(independent.withdrawalDeadline?.value).toBe('2026-08-21');
      expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
      expect(independent.whereToFile?.value).toBe('Secretary of State');
      // 2024: 8 August; 2020: 6 August; neither year has the write-in registration.
      const in2024 = rules.filingTracks({ office: HOUSE, contest: general('2024-11-05') });
      expect(in2024.map((t) => [t.track, t.closesOn.value])).toEqual([
        ['independent', '2024-08-08'],
      ]);
      expect(
        byKind(rules.filingTracks({ office: HOUSE, contest: general('2020-11-03') }), 'independent')
          .closesOn.value,
      ).toBe('2020-08-06');
    });
  });

  it('write-in registrations are a track from 2025', async () => {
    await eachZone(() => {
      // The Thursday before the 3 November 2026 general is 29 October.
      const writeIn = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2026-11-03') }),
        'write_in',
      );
      expect(dates(writeIn)).toEqual({
        opensOn: null,
        petitionDue: null,
        closesOn: '2026-10-29',
        closesTime: '17:00',
      });
      expect(writeIn.closesOn.citation.citation).toBe('17 V.S.A. § 2472(b)(5)(A)');
      expect(
        byKind(rules.filingTracks({ office: HOUSE, contest: primary('2026-08-11') }), 'write_in')
          .closesOn.citation.citation,
      ).toBe('17 V.S.A. § 2370(a)(1)');
      expect(
        rules
          .filingTracks({ office: HOUSE, contest: primary('2024-08-13') })
          .some((t) => t.track === 'write_in'),
      ).toBe(false);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const type of VT_RUN_PLAN_OFFICE_TYPES.concat(['us-senate', 'us-house'])) {
        for (const year of [2020, 2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: office(type), year })) {
            const kinds = rules.filingTracks({ office: office(type), contest }).map((t) => t.track);
            expect(new Set(kinds).size, `${type} ${contest.date}`).toBe(kinds.length);
          }
        }
      }
      // Another family's track set is not this part's.
      expect(
        rules.filingTracks({
          office: { ...HOUSE, trackSet: 'vt_county_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('member-elected pension trustees have no contest and no track', async () => {
    await eachZone(() => {
      // 16 V.S.A. § 1942(b)(4) and 24 V.S.A. § 5062(n) leave the elections to the boards.
      const trustees = {
        ...office('pension-board', 'teachers-retirement-trustees'),
        partisan: false,
        schedule: VT_PENSION_BOARD,
        trackSet: VT_PENSION_BOARD,
        termYears: 4,
      };
      for (const year of [2024, 2025, 2026, 2027, 2028]) {
        expect(rules.contests({ office: trustees, year })).toEqual([]);
      }
      expect(rules.filingTracks({ office: trustees, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('results are final with the canvass', async () => {
    await eachZone(() => {
      // One week after the general (17 V.S.A. § 2592(g)): 10 November 2026.
      const g = rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') });
      expect([g?.value, g?.citation.citation]).toEqual(['2026-11-10', '17 V.S.A. § 2592(g)']);
      // The primary: one week for State offices, the third day for a Senator (§ 2368).
      expect(
        rules.certificationDate({ office: GOVERNOR, contest: primary('2026-08-11') })?.value,
      ).toBe('2026-08-18');
      expect(
        rules.certificationDate({ office: SENATE, contest: primary('2026-08-11') })?.value,
      ).toBe('2026-08-14');
      expect(rules.certificationDate({ office: HOUSE, contest: primary('2026-08-11') })).toBeNull();
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of VT_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: { ...office(fixtureCase.office.officeTypeId), ...fixtureCase.office },
            contest: fixtureCase.contest,
          });
          for (const t of tracks) {
            if (t.closesTime !== null) {
              expect(t.closesTime.citation.quote, fixtureCase.id).toMatch(/5:00 p\.m\./);
            }
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(vtStatewidePart.runPlanOfficeTypes).toEqual(VT_RUN_PLAN_OFFICE_TYPES);
    for (const type of VT_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'VT');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            '17 V.S.A. § 2921(a)(1)',
          );
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2019-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('sheriff', 'party_primary', '2026-03-01')).toBeNull();
  });
});
