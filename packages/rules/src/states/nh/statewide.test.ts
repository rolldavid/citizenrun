// New Hampshire's statewide family part, run alone on New Hampshire's legal holidays: the
// Secretary of State's published political calendars of 2022, 2024 and 2026 through the shared
// fixture checker, and cases whose expected dates are worked by hand from RSA 652:18, 652:20,
// 653:7, 653:8, 655:14, 655:14-a, 655:19-c, 655:30, 655:41, 655:42 and 655:43 (with 2026, 44 from
// 2028) and the holidays of RSA 288:1 and 288:2, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NH_STATEWIDE_FIXTURES } from '../../__fixtures__/nh/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { nhHolidays } from './holidays.ts';
import {
  NH_PARTISAN,
  NH_RUN_PLAN_OFFICE_TYPES,
  NH_STATE,
  nhPrimaryDate,
  nhStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('NH', nhStatewidePart, nhHolidays);

const NEVER_ROLLS_PERIOD =
  'RSA 655:14: the filing period closes on the Friday of the week after the first Wednesday in June (8 to 14 June), and from 2028 (2026, 44:4) after the first Friday in March (8 to 14 March). No legal holiday of RSA 288:1 or observed Monday of RSA 288:2 falls on a Friday in those ranges (Memorial Day and Labor Day are Mondays, Independence Day is 4 July), so RSA 652:18, II never moves the day';
const NEVER_ROLLS_PAPERS =
  'RSA 655:14-a and 655:41, I: the declaration of intent closes with the filing period (a Friday, 8 to 14 June, or 8 to 14 March from 2028), and nomination papers are due to the supervisors on the Wednesday 5 weeks before the September primary (5 to 11 August), or from 2028 on the Friday 5 weeks before the June primary (7 to 13 May). No legal holiday of RSA 288:1 or observed Monday of RSA 288:2 falls on those weekdays in those ranges, so RSA 652:18, II never moves them';

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_partisan.party_primary',
    trackSet: NH_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_PERIOD },
  },
  {
    id: 'nh.nh_partisan.independent',
    trackSet: NH_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_PAPERS },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'NH',
    rules,
    fixtures: NH_STATEWIDE_FIXTURES,
    declaredRules,
    // The Secretary of State's site and the General Court's statutes.
    officialHosts: ['www.sos.nh.gov', 'sos.nh.gov', 'gc.nh.gov'],
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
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
    state: 'NH',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: NH_STATE,
    trackSet: NH_PARTISAN,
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
const COUNCILOR = office('statewide-executive-other', 'executive-council-district-2');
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
  withdrawal: t.withdrawalDeadline?.value ?? null,
});

describe('NH statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...nhStatewidePart.schedules, ...nhStatewidePart.trackSets]) {
      expect(id).toMatch(/^nh_[a-z0-9_]+$/);
    }
    expect(nhStatewidePart.family).toBe('statewide');
    // The family expansion test checks that the fragment names each of them and no other.
    expect(nhStatewidePart.schedules).toEqual(['nh_state']);
    expect(nhStatewidePart.trackSets).toEqual(['nh_partisan']);
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = nhHolidays(2026);
      expect(calendar.state).toBe('NH');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toMatch(/^RSA 288:[12]$/);
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toBe('https://gc.nh.gov/rsa/html/XXV/288/288-mrg.htm');
      }
      // 2026: the third Mondays of January and February (19th, 16th), the last Monday in May
      // (25th), Independence Day on a Saturday (no observed day: RSA 288:2 moves only a Sunday),
      // the biennial election on 3 November, Thanksgiving the fourth Thursday (26th).
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        '2026-01-01 New Year’s Day',
        '2026-01-19 Martin Luther King, Jr. Civil Rights Day',
        '2026-02-16 Washington’s Birthday',
        '2026-05-25 Memorial Day',
        '2026-07-04 Independence Day',
        '2026-09-07 Labor Day',
        '2026-10-12 Columbus Day',
        '2026-11-03 Biennial election day',
        '2026-11-11 Veterans Day',
        '2026-11-26 Thanksgiving Day',
        '2026-12-25 Christmas Day',
      ]);
      // 2027: no biennial election; 2023: New Year's Day on a Sunday, observed Monday 2 January.
      expect(nhHolidays(2027).holidays.some((h) => h.name === 'Biennial election day')).toBe(false);
      const observed = nhHolidays(2023).holidays.find(
        (h) => h.name === 'New Year’s Day (observed)',
      );
      expect([observed?.date, observed?.citation.citation]).toEqual(['2023-01-02', 'RSA 288:2']);
      expect(() => nhHolidays(2020)).toThrow(RangeError);
    });
  });

  it('everything state-level every two years', async () => {
    await eachZone(() => {
      const of = (o: OfficeRef, year: number) =>
        rules
          .contests({ office: o, year })
          .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
      // The second Tuesday in September and the Tuesday after the first Monday in November.
      for (const o of [GOVERNOR, SENATE, HOUSE, COUNCILOR]) {
        expect(of(o, 2024), o.officeTypeId).toEqual([
          '2024-09-10 primary democratic',
          '2024-09-10 primary republican',
          '2024-11-05 general',
        ]);
        expect(of(o, 2026), o.officeTypeId).toEqual([
          '2026-09-08 primary democratic',
          '2026-09-08 primary republican',
          '2026-11-03 general',
        ]);
        expect(of(o, 2025), o.officeTypeId).toEqual([]);
      }
      expect(
        rules.contests({ office: GOVERNOR, year: 2026 }).map((c) => c.dateCitation.citation),
      ).toEqual(['RSA 653:8', 'RSA 653:8', 'RSA 653:7']);
      expect(() => rules.contests({ office: GOVERNOR, year: 2021 })).toThrow(RangeError);
    });
  });

  it('the primary moves to June from 2028', async () => {
    await eachZone(() => {
      // 2026, 44:1: the second Tuesday in June; 1 June 2028 is a Thursday, so 13 June.
      expect([nhPrimaryDate(2022), nhPrimaryDate(2026), nhPrimaryDate(2028)]).toEqual([
        '2022-09-13',
        '2026-09-08',
        '2028-06-13',
      ]);
      const contests = rules.contests({ office: GOVERNOR, year: 2028 });
      expect(contests.map((c) => [c.date, c.dateCitation.citation])).toEqual([
        ['2028-06-13', 'RSA 653:8 (2026, 44:1)'],
        ['2028-06-13', 'RSA 653:8 (2026, 44:1)'],
        ['2028-11-07', 'RSA 653:7'],
      ]);
      // 2026, 44:4: the first Friday in March (3 March 2028) to the Friday of the following week.
      const party = byKind(
        rules.filingTracks({ office: HOUSE, contest: primary('2028-06-13') }),
        'party_primary',
      );
      expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2028-03-03', '2028-03-10']);
      // 2026, 44:10 and 44:11: the Friday 5 weeks and the Friday one week before the primary, each
      // read as that weekday of the primary's week less the weeks: 12 May and 9 June 2028.
      const independent = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2028-11-07') }),
        'independent',
      );
      expect(dates(independent)).toEqual({
        opensOn: '2028-03-03',
        petitionDue: '2028-05-12',
        closesOn: '2028-03-10',
        closesTime: '17:00',
        withdrawal: '2028-06-09',
      });
    });
  });

  it('the June filing period', async () => {
    await eachZone(() => {
      // 2026: the first Wednesday in June is the 3rd; the Friday of the following week the 12th.
      const tracks = rules.filingTracks({ office: HOUSE, contest: primary('2026-09-08') });
      expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
      const party = byKind(tracks, 'party_primary');
      expect(dates(party)).toEqual({
        opensOn: '2026-06-03',
        petitionDue: null,
        closesOn: '2026-06-12',
        closesTime: '17:00',
        withdrawal: '2026-06-12',
      });
      // RSA 655:19-c: $2 or five primary petitions for a representative.
      expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 200 });
      expect(party.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'fixed', count: 5 }],
      ]);
      expect(party.whereToFile?.value).toBe('The town or city clerk, or the Secretary of State');
      expect(party.closesOn.citation.citation).toBe('RSA 655:14');
      const governor = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: primary('2026-09-08', 'republican') }),
        'party_primary',
      );
      expect([
        governor.fee?.value,
        governor.alternatives[0]?.signatures.value,
        governor.whereToFile?.value,
      ]).toEqual([
        { kind: 'fixed', cents: 10_000 },
        { kind: 'fixed', count: 200 },
        'Secretary of State',
      ]);
      const councilor = byKind(
        rules.filingTracks({ office: COUNCILOR, contest: primary('2026-09-08') }),
        'party_primary',
      );
      expect([councilor.fee?.value, councilor.alternatives[0]?.signatures.value]).toEqual([
        { kind: 'fixed', cents: 2_500 },
        { kind: 'fixed', count: 50 },
      ]);
      // 2024: 5 to 14 June; 2022: 1 to 10 June. RSA 655:15 as read (2025) gives no place to file
      // for those years.
      const in2024 = byKind(
        rules.filingTracks({ office: SENATE, contest: primary('2024-09-10') }),
        'party_primary',
      );
      expect([in2024.opensOn?.value, in2024.closesOn.value, in2024.whereToFile]).toEqual([
        '2024-06-05',
        '2024-06-14',
        null,
      ]);
      expect(
        byKind(
          rules.filingTracks({ office: SENATE, contest: primary('2022-09-13') }),
          'party_primary',
        ).closesOn.value,
      ).toBe('2022-06-10');
    });
  });

  it('the declaration of intent and nomination papers', async () => {
    await eachZone(() => {
      // 2026: declaration of intent 3 to 12 June; papers to the supervisors by Wednesday 5 August
      // (5 weeks before 8 September) and to the Secretary of State by Wednesday 2 September.
      const tracks = rules.filingTracks({ office: SENATE, contest: general('2026-11-03') });
      expect(tracks.map((t) => t.track)).toEqual(['independent']);
      const independent = byKind(tracks, 'independent');
      expect(dates(independent)).toEqual({
        opensOn: '2026-06-03',
        petitionDue: '2026-08-05',
        closesOn: '2026-06-12',
        closesTime: '17:00',
        withdrawal: '2026-09-02',
      });
      expect(independent.fee?.value).toEqual({ kind: 'fixed', cents: 1_000 });
      expect(independent.signatures?.value).toEqual({ kind: 'fixed', count: 750 });
      expect(independent.whereToFile?.value).toBe('Secretary of State');
      expect(
        byKind(
          rules.filingTracks({ office: GOVERNOR, contest: general('2026-11-03') }),
          'independent',
        ).signatures?.value,
      ).toEqual({ kind: 'fixed', count: 3_000 });
      // 2024: 7 August and 4 September; RSA 655:42 before 2025, 102:1 was not read, so no count.
      const in2024 = byKind(
        rules.filingTracks({ office: HOUSE, contest: general('2024-11-05') }),
        'independent',
      );
      expect([
        in2024.petitionDue?.value,
        in2024.withdrawalDeadline?.value,
        in2024.signatures,
      ]).toEqual(['2024-08-07', '2024-09-04', null]);
      // 2022: 10 August and 7 September.
      expect(
        dates(
          byKind(
            rules.filingTracks({ office: HOUSE, contest: general('2022-11-08') }),
            'independent',
          ),
        ),
      ).toEqual({
        opensOn: '2022-06-01',
        petitionDue: '2022-08-10',
        closesOn: '2022-06-10',
        closesTime: '17:00',
        withdrawal: '2022-09-07',
      });
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const type of NH_RUN_PLAN_OFFICE_TYPES.concat(['us-senate', 'us-house'])) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: office(type), year })) {
            const kinds = rules.filingTracks({ office: office(type), contest }).map((t) => t.track);
            expect(new Set(kinds).size, `${type} ${contest.date}`).toBe(kinds.length);
            expect(kinds.length, `${type} ${contest.date}`).toBe(1);
          }
        }
      }
      // Another family's track set is not this part's.
      expect(
        rules.filingTracks({
          office: { ...HOUSE, trackSet: 'nh_county_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('no certification day', () => {
    // RSA 659 declares the result when every return is in; no computable day.
    expect(rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') })).toBeNull();
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of NH_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: { ...office(fixtureCase.office.officeTypeId), ...fixtureCase.office },
            contest: fixtureCase.contest,
          });
          for (const t of tracks) {
            if (t.closesTime !== null) {
              expect(t.closesTime.citation.citation, fixtureCase.id).toBe('RSA 652:20');
              expect(t.closesTime.citation.quote, fixtureCase.id).toMatch(/5 o'clock/);
            }
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(nhStatewidePart.runPlanOfficeTypes).toEqual(NH_RUN_PLAN_OFFICE_TYPES);
    for (const type of NH_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'NH');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', t === 'party_primary' ? 'closes_on' : 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            'RSA 664:12',
          );
          expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
            t === 'party_primary' ? 'RSA 655:19-c, III' : undefined,
          );
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2024-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('sheriff', 'party_primary', '2026-03-01')).toBeNull();
  });
});
