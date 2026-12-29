import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { VA_FIXTURES } from '../__fixtures__/va/index.ts';
import { TUESDAY, isBusinessDay, novemberElectionDay, nthWeekdayOfMonth, roll } from '../dates.ts';
import { runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { NotYetRolled, RuleDeclaration } from '../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef } from '../types.ts';
import { vaRules } from './va.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

/**
 * The § 24.2-507 deadline, 7:00 p.m. on the third Tuesday in June, of the va_partisan independent
 * track and the va_nonpartisan track: June 19 is a legal holiday that first meets that Tuesday in
 * 2029, after every searched calendar (2022 to 2026), and the Department of Elections points a
 * deadline on a holiday to the next day that is not a Saturday, Sunday or legal holiday (§ 1-210(C),
 * D-889). The roll case is worked by hand: the third Tuesday in June 2029 is June 19, Juneteenth,
 * and the next business day is Wednesday, June 20, 2029. It is never a fixture (D-380).
 */
const JUNE_DEADLINE_NOT_YET_ROLLED: NotYetRolled = {
  published: false,
  fields: [{ field: 'closesOn', weekday: TUESDAY }],
  direction: 'next_business_day',
  searchedYears: [2022, 2023, 2024, 2025, 2026],
  rollCase: { year: 2029, field: 'closesOn', unrolled: '2029-06-19', expected: '2029-06-20' },
  reason:
    'The third Tuesday in June is June 19, a legal holiday, first in 2029; no bulletin of 2022 to 2026 shows the deadline moved',
};

/**
 * The same deadline on the va_nonpartisan track. Its cases name a school board, which has no contest
 * without a cited key (D-923), and a soil and water conservation district, elected in the
 * Department of Elections' cycle (2023, 2027, 2031, 2035), so no office of the cases is elected in
 * 2029. The roll case is the next year June 19 is the third Tuesday in June, 2035, worked by hand
 * the same way: the next business day is Wednesday, June 20, 2035.
 */
const NONPARTISAN_JUNE_DEADLINE_NOT_YET_ROLLED: NotYetRolled = {
  ...JUNE_DEADLINE_NOT_YET_ROLLED,
  rollCase: { year: 2035, field: 'closesOn', unrolled: '2035-06-19', expected: '2035-06-20' },
  reason:
    'The third Tuesday in June is June 19, a legal holiday, in 2029 and 2035; no office the nonpartisan cases name is elected in 2029, and no bulletin of 2022 to 2026 shows the deadline moved',
};

/** The rules the fixtures exercise. */
const DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'va.va_partisan.party_primary',
    trackSet: 'va_partisan',
    track: 'party_primary',
    // HB 29 (2026) gave the 2026 House primary a closing day on Memorial Day; the Department of
    // Elections extended it to the next day.
    rolled: {
      caseId: 'va-2026-us-house-primary',
      field: 'closesOn',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'va.va_partisan.independent',
    trackSet: 'va_partisan',
    track: 'independent',
    rolled: JUNE_DEADLINE_NOT_YET_ROLLED,
  },
  {
    id: 'va.va_nonpartisan.nonpartisan',
    trackSet: 'va_nonpartisan',
    track: 'nonpartisan',
    rolled: NONPARTISAN_JUNE_DEADLINE_NOT_YET_ROLLED,
  },
];

const PARTISAN_OFFICE_TYPES = [
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-senate',
  'state-house',
  'sheriff',
  'district-attorney',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'county-commission',
  'city-council',
  'mayor',
];

runStateRulesSuite({
  state: 'VA',
  rules: vaRules,
  fixtures: VA_FIXTURES,
  declaredRules: DECLARED_RULES,
  officialHosts: ['elections.virginia.gov', 'law.lis.virginia.gov'],
  partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
});

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'VA',
    templateKey: 'county-commission',
    officeTypeId: 'county-commission',
    jurisdictionKind: 'county',
    countyGeoid: '51087',
    partisan: true,
    schedule: 'va_june_primary',
    trackSet: 'va_partisan',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

function only<T>(items: readonly T[]): T {
  expect(items).toHaveLength(1);
  const [item] = items;
  if (item === undefined) {
    throw new Error('expected one item');
  }
  return item;
}

describe('VA rules module', () => {
  it('the primary window is the 92nd to the 75th day', async () => {
    // The rule's arithmetic for the 2027-06-15 primary, worked by hand; no calendar publishes it yet.
    await eachZone(() => {
      const contest: ContestRef = { date: '2027-06-15', kind: 'primary', party: 'democratic' };
      const track = only(vaRules.filingTracks({ office: office({}), contest }));
      expect(track.track).toBe('party_primary');
      expect(track.opensOn?.value).toBe('2027-03-15');
      expect(track.closesOn.value).toBe('2027-04-01');
      expect(track.closesTime?.value).toBe('17:00');
      expect(track.closesTime?.citation.quote).toContain('5:00 p.m.');
    });
  });

  it('independents file by 7 p.m. on the third Tuesday in June', async () => {
    await eachZone(() => {
      for (const year of [2026, 2027, 2028]) {
        const contest: ContestRef = {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
        };
        const track = only(vaRules.filingTracks({ office: office({}), contest }));
        expect(track.track).toBe('independent');
        expect(track.opensOn).toBeNull();
        expect(track.closesOn.value).toBe(nthWeekdayOfMonth(year, 6, TUESDAY, 3));
        expect(track.closesTime?.value).toBe('19:00');
        expect(track.closesTime?.citation.quote).toMatch(/7:00 p\.?m/);
      }
    });
  });

  it('the statewide cycle is in odd years', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2032; year++) {
        const generals = vaRules
          .contests({
            office: office({ officeTypeId: 'governor', jurisdictionKind: 'state' }),
            year,
          })
          .filter((c) => c.kind === 'general');
        expect(generals.length).toBe(year === 2025 || year === 2029 ? 1 : 0);
      }
    });
  });

  it('Election Day is a Virginia holiday when the statute lists it', async () => {
    await eachZone(() => {
      const holiday = vaRules.holidays(2026).holidays.find((h) => h.date === '2026-11-03');
      expect(holiday?.name).toBe('Election Day');
      expect(holiday?.citation.citation).toBe('Va. Code § 2.2-3300');
      expect(holiday?.citation.quote).toContain('Election Day');
      const section = 'https://law.lis.virginia.gov/vacode/title2.2/chapter33/section2.2-3300/';
      expect(holiday?.citation.sourceUrl).toBe(section);
      const election = vaRules
        .contests({
          office: office({ officeTypeId: 'state-house', jurisdictionKind: 'state' }),
          year: 2027,
        })
        .find((c) => c.kind === 'general');
      expect(election?.date).toBe('2027-11-02');
      expect(election?.dateCitation).toMatchObject({
        sourceUrl: section,
        citation: 'Va. Code § 2.2-3300',
      });
    });
  });

  it('holidays are cited', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2028; year++) {
        const { holidays } = vaRules.holidays(year);
        expect(holidays.length).toBeGreaterThanOrEqual(13);
        for (const holiday of holidays) {
          expect(new URL(holiday.citation.sourceUrl).protocol).toBe('https:');
          expect(holiday.citation.quote.trim()).not.toBe('');
          expect(holiday.date.startsWith(`${String(year)}-`)).toBe(true);
        }
      }
    });
  });

  it('each holiday the rules can meet rolls', async () => {
    await eachZone(() => {
      // Memorial Day 2026, the closing day of the 2026 House primary window before it moved.
      const cal2026 = vaRules.holidays(2026);
      expect(roll('2026-05-25', 'next_business_day', cal2026)).toBe('2026-05-26');
      expect(roll('2026-05-24', 'previous_business_day', cal2026)).toBe('2026-05-22');
      // Juneteenth 2029, the third Tuesday in June of that year.
      const cal2029 = vaRules.holidays(2029);
      expect(roll('2029-06-19', 'next_business_day', cal2029)).toBe('2029-06-20');
      expect(roll('2029-06-17', 'previous_business_day', cal2029)).toBe('2029-06-15');
    });
  });

  it('the third Tuesday in June meets Juneteenth in 2029 and moves to the next day', async () => {
    await eachZone(() => {
      const contest: ContestRef = { date: '2029-11-06', kind: 'general', party: null };
      const track = only(vaRules.filingTracks({ office: office({}), contest }));
      expect(isBusinessDay('2029-06-19', vaRules.holidays(2029))).toBe(false);
      expect(track.closesOn.value).toBe('2029-06-20');
      expect(track.closesOn.citation.citation).toBe('Va. Code § 1-210(C)');
      expect(track.closesTime?.value).toBe('19:00');
      const unmoved = only(
        vaRules.filingTracks({
          office: office({}),
          contest: { date: '2028-11-07', kind: 'general', party: null },
        }),
      );
      expect(unmoved.closesOn.value).toBe('2028-06-20');
      expect(unmoved.closesOn.citation.citation).toBe('Va. Code § 24.2-507');
    });
  });

  it('every schedule and track set answers', async () => {
    await eachZone(() => {
      for (const year of [2026, 2027]) {
        for (const schedule of vaRules.schedules) {
          expect(() => vaRules.contests({ office: office({ schedule }), year })).not.toThrow();
        }
        for (const trackSet of vaRules.trackSets) {
          for (const contest of [
            { date: `${String(year)}-06-15`, kind: 'primary', party: 'republican' },
            { date: `${String(year)}-11-02`, kind: 'general', party: null },
          ] satisfies ContestRef[]) {
            expect(() =>
              vaRules.filingTracks({ office: office({ trackSet }), contest }),
            ).not.toThrow();
          }
        }
      }
    });
  });

  it('an unknown schedule throws', async () => {
    await eachZone(() => {
      expect(() =>
        vaRules.contests({ office: office({ schedule: 'va_unknown' }), year: 2027 }),
      ).toThrow(RangeError);
      expect(() =>
        vaRules.filingTracks({
          office: office({ trackSet: 'va_unknown' }),
          contest: { date: '2027-11-02', kind: 'general', party: null },
        }),
      ).toThrow(RangeError);
    });
  });

  it('the ids with no output by statute return nothing', async () => {
    await eachZone(() => {
      for (let year = 2023; year <= 2030; year++) {
        expect(vaRules.contests({ office: office({ schedule: 'va_may_general' }), year })).toEqual(
          [],
        );
        expect(
          vaRules.contests({ office: office({ schedule: 'va_no_public_election' }), year }),
        ).toEqual([]);
        expect(
          vaRules.filingTracks({
            office: office({ trackSet: 'va_may' }),
            contest: { date: `${String(year)}-05-04`, kind: 'general', party: null },
          }),
        ).toEqual([]);
      }
    });
  });

  it('the 2026 primary moved to August 4 and the window stayed in March', async () => {
    await eachZone(() => {
      const contests = vaRules.contests({
        office: office({ officeTypeId: 'state-house' }),
        year: 2027,
      });
      expect(contests.map((c) => c.date)).toEqual(['2027-06-15', '2027-06-15', '2027-11-02']);
      expect(contests[0]?.dateCitation).toMatchObject({
        citation: 'Va. Code § 24.2-515',
        sourceUrl: 'https://law.lis.virginia.gov/vacode/title24.2/chapter5/section24.2-515/',
        validFrom: '2027-01-01',
      });
      expect(contests[0]?.dateCitation.quote).toContain('presidential candidates');
      expect(contests[1]?.dateCitation).toEqual(contests[0]?.dateCitation);
      const senate = vaRules.contests({
        office: office({ officeTypeId: 'us-senate', jurisdictionKind: 'state' }),
        year: 2026,
      });
      expect(senate.filter((c) => c.kind === 'primary').map((c) => c.date)).toEqual([
        '2026-08-04',
        '2026-08-04',
      ]);
      const track = only(
        vaRules.filingTracks({
          office: office({ officeTypeId: 'us-senate' }),
          contest: { date: '2026-08-04', kind: 'primary', party: 'republican' },
        }),
      );
      expect([track.opensOn?.value, track.closesOn.value]).toEqual(['2026-03-16', '2026-04-02']);
    });
  });

  it('runoffs and nonpartisan primaries have no filing track', async () => {
    await eachZone(() => {
      for (const kind of ['primary_runoff', 'general_runoff', 'special'] as const) {
        const contest: ContestRef = { date: '2027-07-13', kind, party: null };
        expect(vaRules.filingTracks({ office: office({}), contest })).toEqual([]);
      }
      expect(
        vaRules.filingTracks({
          office: office({ trackSet: 'va_nonpartisan' }),
          contest: { date: '2027-06-15', kind: 'primary', party: 'democratic' },
        }),
      ).toEqual([]);
    });
  });

  it('certification follows the canvass statutes', async () => {
    await eachZone(() => {
      const general: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
      expect(
        vaRules.certificationDate({
          office: office({ officeTypeId: 'state-senate' }),
          contest: general,
        })?.value,
      ).toBe('2027-12-06');
      expect(vaRules.certificationDate({ office: office({}), contest: general })?.value).toBe(
        '2027-11-12',
      );
      expect(
        vaRules.certificationDate({
          office: office({}),
          contest: { date: '2023-11-07', kind: 'general', party: null },
        })?.value,
      ).toBe('2023-11-14');
      expect(
        vaRules.certificationDate({
          office: office({}),
          contest: { date: '2027-06-15', kind: 'primary', party: 'democratic' },
        }),
      ).toBeNull();
    });
  });

  it('county pay where the statute states it', async () => {
    const officer = (templateKey: string, population: number): OfficeRef =>
      office({ templateKey, officeTypeId: 'county-assessor', population });
    // Appropriation Act, 2026 Spec. Sess. I, ch. 1, Item 63 A: one population per band, the first
    // year's salary (August 1, 2026 to June 30, 2027).
    const commissioners: readonly (readonly [population: number, dollars: number])[] = [
      [5_000, 83_495],
      [15_000, 92_778],
      [30_000, 103_085],
      [55_000, 114_535],
      [85_000, 127_263],
      [130_000, 141_398],
      [210_000, 148_846],
      [400_000, 169_143],
    ];
    await eachZone(() => {
      for (const templateKey of [
        'county-commissioner-of-revenue',
        'city-commissioner-of-revenue',
      ]) {
        for (const [population, dollars] of commissioners) {
          const pay = vaRules.countyPay({ office: officer(templateKey, population), year: 2026 });
          expect(pay?.value).toEqual({ amountCents: dollars * 100, period: 'year' });
          expect(pay?.citation).toMatchObject({
            citation: 'Appropriation Act, 2026 Va. Acts Spec. Sess. I, ch. 1, Item 63 A',
            sourceUrl: 'https://budget.lis.virginia.gov/get/budget/5311/HB30/',
            validFrom: '2026-08-01',
            validTo: '2027-06-30',
          });
          expect(
            pay?.citation.quote.startsWith(
              'The annual salaries of county or city commissioners of the revenue shall be as hereinafter prescribed',
            ),
          ).toBe(true);
          expect(pay?.citation.quote.endsWith(`$${dollars.toLocaleString('en-US')}`)).toBe(true);
        }
      }
      // The second year, July 1, 2027 to June 30, 2028: the quote runs through the band's row.
      const second = vaRules.countyPay({
        office: officer('county-commissioner-of-revenue', 55_000),
        year: 2027,
      });
      expect(second?.value).toEqual({ amountCents: 11_854_400, period: 'year' });
      expect(second?.citation).toMatchObject({ validFrom: '2027-07-01', validTo: '2028-06-30' });
      expect(second?.citation.quote.endsWith('40,000-69,999 $114,535 $118,544')).toBe(true);
      // Items 65 A.1 and 66 A.1 in the top band, which no aggregate population can change.
      const clerk = vaRules.countyPay({
        office: officer('county-clerk-of-circuit-court', 400_000),
        year: 2026,
      });
      expect(clerk?.value).toEqual({ amountCents: 19_630_300, period: 'year' });
      expect(clerk?.citation.citation).toBe(
        'Appropriation Act, 2026 Va. Acts Spec. Sess. I, ch. 1, Item 65 A.1',
      );
      expect(clerk?.citation.quote.endsWith('250,000 and above $196,303')).toBe(true);
      expect(
        vaRules.countyPay({ office: officer('city-clerk-of-circuit-court', 400_000), year: 2027 })
          ?.value,
      ).toEqual({ amountCents: 20_317_400, period: 'year' });
      const treasurer = vaRules.countyPay({
        office: officer('county-treasurer', 400_000),
        year: 2026,
      });
      expect(treasurer?.value).toEqual({ amountCents: 16_914_300, period: 'year' });
      expect(treasurer?.citation.citation).toBe(
        'Appropriation Act, 2026 Va. Acts Spec. Sess. I, ch. 1, Item 66 A.1',
      );
    });
  });

  it('null where no amount is stated', async () => {
    const officer = (templateKey: string, population: number | null): OfficeRef =>
      office({ templateKey, officeTypeId: 'county-assessor', population });
    await eachZone(() => {
      const none = (templateKey: string, population: number | null, year = 2026): void => {
        expect(vaRules.countyPay({ office: officer(templateKey, population), year })).toBeNull();
      };
      // A sheriff's table turns on the office's duties (Item 60 A.1), a city treasurer's on whether
      // it collects taxes (Item 66 A.2), and an attorney for the Commonwealth serving two localities
      // adds $1,000 (Item 64 A.2).
      for (const population of [5_000, 55_000, 400_000]) {
        none('county-sheriff', population);
        none('city-sheriff', population);
        none('city-treasurer', population);
        none('county-commonwealths-attorney', population);
        none('city-commonwealths-attorney', population);
      }
      // A clerk or treasurer for two localities takes their aggregate population: below the top
      // band the band is not known.
      none('county-clerk-of-circuit-court', 130_000);
      none('city-clerk-of-circuit-court', 5_000);
      none('county-treasurer', 210_000);
      // Near a band edge the Act's population (Item 67 A.1) could fall in the next band.
      for (const population of [9_500, 10_500, 66_000, 240_000, 260_000]) {
        none('county-commissioner-of-revenue', population);
      }
      none('county-clerk-of-circuit-court', 260_000);
      // No population, a year the Act does not cover, an office the Act does not pay.
      none('county-commissioner-of-revenue', null);
      none('county-commissioner-of-revenue', 55_000, 2025);
      none('county-commissioner-of-revenue', 55_000, 2028);
      none('county-commission', 55_000);
      none('henrico-board-of-supervisors-varina', 400_000);
    });
  });

  it('holidays are served from 2021 to 2100', async () => {
    await eachZone(() => {
      expect(() => vaRules.holidays(2020)).toThrow(RangeError);
      expect(() => vaRules.holidays(2101)).toThrow(RangeError);
      expect(vaRules.holidays(2100).year).toBe(2100);
      // Juneteenth is in the list from March 1, 2021; New Year's Day 2022, a Saturday, is
      // observed on Friday, December 31, 2021.
      const dates2021 = vaRules.holidays(2021).holidays.map((h) => h.date);
      expect(dates2021).toContain('2021-06-18');
      expect(dates2021).toContain('2021-12-31');
    });
  });
});

/**
 * The election years of each by-district template key from 2026 to 2031, read by hand from the
 * Department of Elections' schedules (the column each district's cells sit in): the city council
 * and city school board schedules of November in even years (2026, 2028, 2030) and the county board
 * of supervisors and county school board schedules (2027, 2029, 2031).
 */
const VA_KEY_YEARS: readonly {
  readonly keys: readonly string[];
  readonly officeTypeId: string;
  readonly jurisdictionKind: OfficeRef['jurisdictionKind'];
  readonly years: readonly number[];
}[] = [
  {
    keys: [1, 3, 5, 7].flatMap((n) => [
      `virginia-beach-city-council-district-${String(n)}`,
      `virginia-beach-school-board-district-${String(n)}`,
    ]),
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    years: [2028],
  },
  {
    // The at-large seat sits in the 2028 column of the city school board schedule.
    keys: ['virginia-beach-school-board-at-large'],
    officeTypeId: 'school-board',
    jurisdictionKind: 'city',
    years: [2028],
  },
  {
    keys: [2, 4, 6, 8, 9, 10].flatMap((n) => [
      `virginia-beach-city-council-district-${String(n)}`,
      `virginia-beach-school-board-district-${String(n)}`,
    ]),
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    years: [2026, 2030],
  },
  {
    keys: ['richmond-city-council', 'richmond-school-board'],
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    years: [2028],
  },
  {
    keys: ['norfolk-city-council-ward', 'norfolk-school-board-ward'],
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    years: [2026, 2030],
  },
  {
    keys: [
      'norfolk-city-council-superward-6',
      'norfolk-city-council-superward-7',
      'norfolk-school-board-superward-6',
      'norfolk-school-board-superward-7',
    ],
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    years: [2028],
  },
  {
    keys: ['brookland', 'fairfield', 'three-chopt', 'tuckahoe', 'varina'].flatMap((d) => [
      `henrico-board-of-supervisors-${d}`,
      `henrico-school-board-${d}`,
    ]),
    officeTypeId: 'county-commission',
    jurisdictionKind: 'county',
    years: [2027, 2031],
  },
];

describe('VA by-district offices by template key (D-894)', () => {
  it('each key has a contest only in its schedule years', async () => {
    await eachZone(() => {
      for (const group of VA_KEY_YEARS) {
        for (const templateKey of group.keys) {
          for (const [schedule, trackSet] of [
            ['va_november_general', 'va_nonpartisan'],
            ['va_june_primary', 'va_partisan'],
          ] as const) {
            const keyed = office({
              templateKey,
              officeTypeId: group.officeTypeId,
              jurisdictionKind: group.jurisdictionKind,
              schedule,
              trackSet,
            });
            const years: number[] = [];
            for (let year = 2026; year <= 2031; year++) {
              const generals = vaRules
                .contests({ office: keyed, year })
                .filter((c) => c.kind === 'general');
              expect(generals.length).toBeLessThanOrEqual(1);
              if (generals.length === 1) {
                years.push(year);
                expect(generals[0]?.date).toBe(novemberElectionDay(year));
              }
              // A partisan keyed office has its primaries in the same years only, except
              // Virginia Beach and Norfolk councils which are petition-only by city charter.
              const petitionOnly =
                templateKey.startsWith('virginia-beach-city-council-') ||
                templateKey.startsWith('norfolk-city-council-');
              const primaries = vaRules
                .contests({ office: keyed, year })
                .filter((c) => c.kind === 'primary');
              expect(primaries.length).toBe(
                !petitionOnly && schedule === 'va_june_primary' && generals.length === 1 ? 2 : 0,
              );
            }
            expect(years).toEqual(group.years);
          }
        }
      }
    });
  });

  it('the four-year cycle runs on after the schedules', async () => {
    await eachZone(() => {
      const keyed = (templateKey: string) =>
        office({ templateKey, schedule: 'va_november_general', trackSet: 'va_nonpartisan' });
      const years = (templateKey: string) =>
        [2032, 2033, 2034, 2035].filter(
          (year) => vaRules.contests({ office: keyed(templateKey), year }).length > 0,
        );
      expect(years('virginia-beach-city-council-district-1')).toEqual([2032]);
      expect(years('virginia-beach-city-council-district-2')).toEqual([2034]);
      expect(years('henrico-board-of-supervisors-varina')).toEqual([2035]);
    });
  });

  it('a key with no cited cycle has no contest in any year (D-923)', async () => {
    await eachZone(() => {
      for (let year = 2026; year <= 2031; year++) {
        for (const [templateKey, officeTypeId, jurisdictionKind, schedule] of [
          ['chesapeake-city-council', 'city-council', 'city', 'va_november_general'],
          ['chesapeake-city-council', 'city-council', 'city', 'va_june_primary'],
          ['school-board', 'school-board', 'school_district', 'va_november_general'],
          ['fairfax-board-of-supervisors', 'county-commission', 'county', 'va_june_primary'],
        ] as const) {
          const unkeyed = office({
            templateKey,
            officeTypeId,
            jurisdictionKind,
            schedule,
            trackSet: schedule === 'va_june_primary' ? 'va_partisan' : 'va_nonpartisan',
            partisan: schedule === 'va_june_primary',
          });
          expect(
            vaRules.contests({ office: unkeyed, year }),
            `${templateKey} ${String(year)}`,
          ).toEqual([]);
        }
        // A keyed office's type alone does not move a statewide or constitutional cycle.
        const sheriff = office({
          templateKey: 'sheriff',
          officeTypeId: 'sheriff',
          jurisdictionKind: 'county',
          schedule: 'va_november_general',
        });
        expect(vaRules.contests({ office: sheriff, year }).length).toBe(year % 4 === 3 ? 1 : 0);
      }
    });
  });

  it('each keyed general cites its schedule with an https link and a quote', async () => {
    await eachZone(() => {
      for (const group of VA_KEY_YEARS) {
        for (const templateKey of group.keys) {
          for (const year of group.years) {
            const [general] = vaRules.contests({
              office: office({
                templateKey,
                officeTypeId: group.officeTypeId,
                jurisdictionKind: group.jurisdictionKind,
                schedule: 'va_november_general',
                trackSet: 'va_nonpartisan',
              }),
              year,
            });
            const citation = general?.dateCitation;
            expect(citation?.sourceUrl).toMatch(
              /^https:\/\/www\.elections\.virginia\.gov\/media\/boardpapers\/calendar\/[^/]+\.pdf$/,
            );
            expect(citation?.citation).toMatch(/^Department of Elections, /);
            expect(citation?.quote.length).toBeGreaterThan(40);
            expect(citation?.validTo).toBeNull();
          }
        }
      }
    });
  });

  it('a keyed office files on the same deadline as any other', async () => {
    await eachZone(() => {
      const contest: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
      const keyed = only(
        vaRules.filingTracks({
          office: office({
            templateKey: 'richmond-city-council',
            officeTypeId: 'city-council',
            jurisdictionKind: 'city',
            schedule: 'va_november_general',
            trackSet: 'va_nonpartisan',
          }),
          contest,
        }),
      );
      const plain = only(
        vaRules.filingTracks({
          office: office({
            officeTypeId: 'city-council',
            jurisdictionKind: 'city',
            schedule: 'va_november_general',
            trackSet: 'va_nonpartisan',
          }),
          contest,
        }),
      );
      expect(keyed).toMatchObject({
        track: plain.track,
        opensOn: plain.opensOn,
        closesOn: plain.closesOn,
        closesTime: plain.closesTime,
      });
      expect(keyed.petitionDue).toEqual(plain.closesOn);
      expect(plain.petitionDue).toBeNull();
      expect(plain.whereToFile).toBeNull();
    });
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('VA', {
        templateKey: 'fixture-board-of-supervisors-district',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        countyGeoid: '51087',
        partisan: true,
        schedule: 'va_june_primary',
        trackSet: 'va_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(vaRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(vaRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of vaRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('VA', {
        templateKey: 'henrico-board-of-supervisors-brookland',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        countyGeoid: '51087',
        partisan: true,
        schedule: 'va_june_primary',
        trackSet: 'va_partisan',
        termYears: 4,
      });
      const years = [2026, 2027, 2028, 2031];
      expect(generalYears(vaRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(vaRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(vaRules, cited, years),
        );
      }
    });
  });
});

describe('VA regular filings from 2027', () => {
  const primary: ContestRef = { date: '2027-06-15', kind: 'primary', party: 'republican' };
  const general: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
  const filings = (overrides: Partial<OfficeRef>, contest: ContestRef) =>
    only(vaRules.filingTracks({ office: office(overrides), contest }));
  const sheriff = { officeTypeId: 'sheriff', templateKey: 'county-sheriff' };
  it('retains the ordinary cutoff and the text of the conditional extension for another candidate', () => {
    const track = filings(sheriff, primary);
    expect(track.whereToFile?.citation.citation).toBe('Va. Code § 24.2-522(B)');
    expect(track.opensOn?.value).toBe('2027-03-15');
    expect(track.closesOn.value).toBe('2027-04-01');
    expect(track.closesOn.citation.validFrom).toBe('2027-01-01');
    expect(track.closesOn.citation.quote).toContain('subsequently withdrawn before 5:00 p.m.');
    expect(track.closesOn.citation.quote).toContain(
      'any person other than the person who was the incumbent',
    );
    expect(track.closesOn.citation.quote).toContain('seventieth day');
    expect(track.fee).toBeNull();
    expect(track.petitionDue).toEqual(track.closesOn);
    expect(track.petitionOpens?.value).toBe('2027-01-01');
    expect(track.signatures?.value).toEqual({ kind: 'fixed', count: 125 });
    expect(track.signatures?.citation.citation).toBe('Va. Code § 24.2-521(B)(4)');
  });
  it.each([
    ['state-house', 125],
    ['state-senate', 250],
  ] as const)('keeps the signature start distinct from filing for %s', (officeTypeId, count) => {
    const track = filings({ jurisdictionKind: 'state', officeTypeId }, general);
    expect(track.whereToFile?.citation.citation).toBe('Va. Code § 24.2-505(B)');
    expect(track.opensOn?.value).toBe('2027-01-04');
    expect(track.opensOn?.citation.sourceUrl).toContain('2027-11-02_GA_Bulletin.pdf');
    expect(track.petitionOpens?.value).toBe('2027-01-01');
    expect(track.petitionDue).toEqual(track.closesOn);
    expect(track.petitionDue?.value).toBe('2027-06-15');
    expect(track.signatures?.value).toEqual({ kind: 'fixed', count });
    expect(track.signatures?.citation.sourceUrl).toContain('section24.2-506/');
  });
  it.each([
    ['state-house', 1_764_000],
    ['state-senate', 1_800_000],
  ] as const)(
    'applies the 2027 primary fee only to the confirmed filing-year minimum for %s',
    (officeTypeId, payAnnualCents) => {
      const ref = {
        jurisdictionKind: 'state',
        officeTypeId,
        templateKey: officeTypeId,
        payAnnualCents,
      } as const;
      for (const party of ['democratic', 'republican']) {
        const t = filings(ref, { ...primary, party });
        expect(t.fee).toMatchObject({
          value: { kind: 'percent_of_annual_pay', percent: 2 },
          citation: {
            sourceUrl: 'https://law.lis.virginia.gov/vacode/title24.2/chapter5/section24.2-523/',
            validFrom: '2027-01-01',
            validTo: '2027-12-31',
          },
        });
        expect(t.fee?.citation.quote).toContain("one year's minimum salary");
        expect(t.whereToFile?.citation.citation).toBe('Va. Code § 24.2-522(B)');
      }
      for (const amount of [null, 0, 3_632_100, 5_000_000, payAnnualCents + 1])
        expect(filings({ ...ref, payAnnualCents: amount }, primary).fee).toBeNull();
      expect(filings({ ...ref, partisan: null }, primary).fee).toBeNull();
      expect(filings({ ...ref, templateKey: 'other' }, primary).fee).toBeNull();
      expect(filings(ref, general).fee?.value).toEqual({ kind: 'none' });
      expect(filings(ref, { ...primary, date: '2027-06-16' }).fee).toBeNull();
      expect(filings(ref, { ...primary, date: '2031-06-17' }).fee).toBeNull();
    },
  );
  it('distinguishes the congressional district primary from the statewide primary', () => {
    const us = { jurisdictionKind: 'state', officeTypeId: 'us-house' } as const;
    const next = { ...primary, date: '2028-06-20' };
    expect(filings(us, next).whereToFile?.citation.citation).toBe('Va. Code § 24.2-522(B)');
    expect(filings(us, { ...general, date: '2028-11-07' }).whereToFile?.citation.citation).toBe(
      'Va. Code § 24.2-505(A)',
    );
    expect(filings(us, next).signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(filings(us, next).fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 2 });
    expect(filings(us, next).fee?.citation.citation).toBe('Va. Code § 24.2-523');
    expect(filings(us, { ...general, date: '2028-11-07' }).fee?.value).toEqual({ kind: 'none' });
    const senator = filings({ ...us, officeTypeId: 'us-senate' }, next);
    expect(senator.whereToFile?.citation.citation).toBe('Va. Code § 24.2-522(C)');
    expect(senator.signatures).toBeNull();
    expect(senator.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 2 });
    const lg = {
      jurisdictionKind: 'state',
      officeTypeId: 'statewide-executive-other',
      templateKey: 'lieutenant-governor',
    } as const;
    const lgPrimary = filings(lg, { ...primary, date: '2029-06-19' });
    expect(lgPrimary.whereToFile?.citation.citation).toBe('Va. Code § 24.2-522(C)');
    expect(lgPrimary.petitionOpens?.value).toBe('2029-01-01');
    expect(lgPrimary.petitionDue).toEqual(lgPrimary.closesOn);
    const lgGeneral = filings(lg, { ...general, date: '2029-11-06' });
    expect(lgGeneral.whereToFile?.citation.citation).toBe('Va. Code § 24.2-505(A)');
    expect(lgGeneral.petitionOpens?.value).toBe('2029-01-01');
    expect(lgGeneral.petitionDue).toEqual(lgGeneral.closesOn);
  });
  it('requires a constitutional role for a miscellaneous county row', () => {
    const city = { jurisdictionKind: 'city', officeTypeId: 'county-row-other' } as const;
    const clerk = filings({ ...city, templateKey: 'city-clerk-of-circuit-court' }, general);
    expect(clerk.whereToFile?.citation.citation).toBe('Va. Code § 24.2-505(C)');
    expect(clerk.signatures?.value).toEqual({ kind: 'fixed', count: 125 });
    expect(filings({ ...city, templateKey: 'city-clerk' }, general).signatures).toBeNull();
    expect(
      filings({ ...city, templateKey: 'county-clerk-of-circuit-court' }, general).whereToFile,
    ).toBeNull();
  });
  it('withholds district-dependent minimums and unverified town requirements', () => {
    const school = {
      jurisdictionKind: 'school_district',
      officeTypeId: 'school-board',
      schedule: 'va_november_general',
      trackSet: 'va_nonpartisan',
      partisan: null,
    } as const;
    const next = { ...general, date: '2028-11-07' };
    expect(
      filings({ ...school, templateKey: 'virginia-beach-school-board-at-large' }, next).signatures
        ?.value,
    ).toEqual({ kind: 'fixed', count: 125 });
    const district = filings(
      { ...school, templateKey: 'virginia-beach-school-board-district-1' },
      next,
    );
    expect(district.signatures).toBeNull();
    expect(district.petitionDue).toEqual(district.closesOn);
    expect(filings({ ...school, templateKey: 'town-school-board' }, next).petitionDue).toBeNull();
    const soil = filings(
      {
        ...school,
        jurisdictionKind: 'special_district',
        officeTypeId: 'soil-water-conservation-board',
        templateKey: 'loudoun-swcd-director',
      },
      general,
    );
    expect(soil.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(soil.opensOn?.value).toBe('2027-01-04');
  });

  it('covers every Virginia local office under the 2027 Local Office Candidate Bulletin', () => {
    // County board of supervisors (statewide generic entry): primary vs independent are distinct
    // windows; independent opens Jan 4, 2027 and closes Jun 15, 2027; primary opens Mar 15, 2027
    // and closes Apr 1, 2027.
    const bosGeneral = filings(
      {
        jurisdictionKind: 'county',
        officeTypeId: 'county-commission',
        templateKey: 'county-board-of-supervisors',
        schedule: 'va_june_primary',
        trackSet: 'va_partisan',
        partisan: true,
      },
      general,
    );
    expect(bosGeneral.opensOn?.value).toBe('2027-01-04');
    expect(bosGeneral.opensOn?.citation.sourceUrl).toContain(
      '2027-11-02-Local-Office-Gen-Bulletin.pdf',
    );
    expect(bosGeneral.closesOn.value).toBe('2027-06-15');
    expect(bosGeneral.closesTime?.value).toBe('19:00');
    expect(bosGeneral.whereToFile?.citation.citation).toBe('Va. Code § 24.2-505(C)');
    expect(bosGeneral.fee?.value).toEqual({ kind: 'none' });
    expect(bosGeneral.petitionOpens?.value).toBe('2027-01-01');
    expect(bosGeneral.petitionDue?.value).toBe('2027-06-15');
    expect(bosGeneral.signatures).toBeNull();

    const bosPrimary = filings(
      {
        jurisdictionKind: 'county',
        officeTypeId: 'county-commission',
        templateKey: 'county-board-of-supervisors',
        schedule: 'va_june_primary',
        trackSet: 'va_partisan',
        partisan: true,
      },
      primary,
    );
    expect(bosPrimary.opensOn?.value).toBe('2027-03-15');
    expect(bosPrimary.closesOn.value).toBe('2027-04-01');
    expect(bosPrimary.closesTime?.value).toBe('17:00');
    expect(bosPrimary.whereToFile?.citation.citation).toBe('Va. Code § 24.2-522(B)');

    // Statewide city council, town council, school board, city mayor, town mayor, town officers,
    // and generic SWCD board all get 2027 opening day Jan 4, 2027 and whereToFile/petition/fee.
    for (const [overrides, expectedSignatures] of [
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'city-council',
          templateKey: 'city-council',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        null,
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'city-council',
          templateKey: 'city-council-partisan',
          schedule: 'va_june_primary',
          trackSet: 'va_partisan',
          partisan: true,
        },
        null,
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'city-council',
          templateKey: 'town-council',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        null,
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'mayor',
          templateKey: 'city-mayor',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        { kind: 'fixed', count: 125 },
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'mayor',
          templateKey: 'city-mayor-partisan',
          schedule: 'va_june_primary',
          trackSet: 'va_partisan',
          partisan: true,
        },
        { kind: 'fixed', count: 125 },
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'mayor',
          templateKey: 'town-mayor',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        null,
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'city-officer',
          templateKey: 'town-recorder',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        { kind: 'fixed', count: 50 },
      ],
      [
        {
          jurisdictionKind: 'city',
          officeTypeId: 'city-officer',
          templateKey: 'town-treasurer',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        { kind: 'fixed', count: 50 },
      ],
      [
        {
          jurisdictionKind: 'school_district',
          officeTypeId: 'school-board',
          templateKey: 'school-board',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        null,
      ],
      [
        {
          jurisdictionKind: 'special_district',
          officeTypeId: 'soil-water-conservation-board',
          templateKey: 'soil-water-conservation-district-board',
          schedule: 'va_november_general',
          trackSet: 'va_nonpartisan',
          partisan: false,
        },
        { kind: 'fixed', count: 25 },
      ],
    ] as const) {
      const track = filings(overrides, general);
      expect(track.opensOn?.value, overrides.templateKey).toBe('2027-01-04');
      expect(track.closesOn.value, overrides.templateKey).toBe('2027-06-15');
      expect(track.whereToFile?.citation.citation, overrides.templateKey).toBe(
        'Va. Code § 24.2-505(C)',
      );
      expect(track.fee?.value, overrides.templateKey).toEqual({ kind: 'none' });
      expect(track.petitionOpens?.value, overrides.templateKey).toBe('2027-01-01');
      expect(track.petitionDue?.value, overrides.templateKey).toBe('2027-06-15');
      expect(track.signatures?.value ?? null, overrides.templateKey).toEqual(expectedSignatures);
    }
  });
  it('does not expand coverage for off-calendar, unsupported party or prior contests', () => {
    for (const c of [
      { ...primary, date: '2027-06-08' },
      { ...primary, party: 'other' },
      { ...primary, date: '2026-08-04' },
      { ...general, party: 'democratic' },
    ]) {
      expect(filings(sheriff, c)).toMatchObject({
        signatures: null,
        petitionDue: null,
        whereToFile: null,
      });
    }
  });

  it('Virginia Beach and Norfolk mayor and council are petition-only with no party primary', () => {
    for (const [templateKey, officeTypeId] of [
      ['virginia-beach-mayor', 'mayor'],
      ['virginia-beach-city-council-district-1', 'city-council'],
      ['norfolk-mayor', 'mayor'],
      ['norfolk-city-council-superward-6', 'city-council'],
    ] as const) {
      const target = office({
        templateKey,
        officeTypeId,
        jurisdictionKind: 'city',
        schedule: 'va_november_general',
        trackSet: 'va_nonpartisan',
        partisan: false,
      });
      const list = vaRules.contests({ office: target, year: 2028 });
      expect(
        list.map((c) => c.kind),
        templateKey,
      ).toEqual(['general']);
      const contest = list[0];
      expect(contest).toBeDefined();
      if (!contest) continue;
      const tracks = vaRules.filingTracks({ office: target, contest });
      expect(
        tracks.map((t) => [t.track, t.closesOn.value, t.closesTime?.value]),
        templateKey,
      ).toEqual([['nonpartisan', '2028-06-20', '19:00']]);
    }
  });

  it('shared city constitutional officers follow county election years while solo cities keep city years', () => {
    for (const [templateKey, officeTypeId] of [
      ['city-sheriff-shared', 'sheriff'],
      ['city-commonwealths-attorney-shared', 'district-attorney'],
      ['city-treasurer-shared', 'county-treasurer'],
    ] as const) {
      const shared = office({
        templateKey,
        officeTypeId,
        jurisdictionKind: 'city',
        schedule: 'va_june_primary',
        trackSet: 'va_partisan',
        partisan: true,
        termYears: 4,
      });
      const in2027 = vaRules.contests({ office: shared, year: 2027 });
      expect(in2027.find((c) => c.kind === 'general')?.date, templateKey).toBe('2027-11-02');
      expect(vaRules.contests({ office: shared, year: 2029 }), templateKey).toEqual([]);
    }

    const soloSheriff = office({
      templateKey: 'city-sheriff',
      officeTypeId: 'sheriff',
      jurisdictionKind: 'city',
      schedule: 'va_june_primary',
      trackSet: 'va_partisan',
      partisan: true,
      termYears: 4,
    });
    expect(vaRules.contests({ office: soloSheriff, year: 2027 })).toEqual([]);
    expect(
      vaRules.contests({ office: soloSheriff, year: 2029 }).find((c) => c.kind === 'general')?.date,
    ).toBe('2029-11-06');

    const sharedClerk = office({
      templateKey: 'city-clerk-of-circuit-court-shared',
      officeTypeId: 'county-row-other',
      jurisdictionKind: 'city',
      schedule: 'va_june_primary',
      trackSet: 'va_partisan',
      partisan: true,
      termYears: 8,
    });
    expect(vaRules.contests({ office: sharedClerk, year: 2027 })).toEqual([]);
    expect(
      vaRules.contests({ office: sharedClerk, year: 2031 }).find((c) => c.kind === 'general')?.date,
    ).toBe('2031-11-04');
    expect(
      vaRules.countyPay({
        office: { ...sharedClerk, population: 400_000 },
        year: 2027,
      })?.value,
    ).toEqual({ amountCents: 20_317_400, period: 'year' });
  });
});
