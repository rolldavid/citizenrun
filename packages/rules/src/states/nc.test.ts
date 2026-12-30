import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NC_FIXTURES } from '../__fixtures__/nc/index.ts';
import {
  daysBefore,
  FRIDAY,
  isBusinessDay,
  MONDAY,
  roll,
  SATURDAY,
  SUNDAY,
  weekdayOf,
} from '../dates.ts';
import { runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import type { ContestOut, OfficeRef } from '../types.ts';
import { ncRules } from './nc.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears as generalYearsOf,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nc.nc_partisan.party_primary',
    trackSet: 'nc_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'G.S. 163-106.2 opens filing on the first Monday in December (1 to 7 December) and closes it on the third Friday (15 to 21 December), days no holiday of G.S. 103-4 reaches',
    },
  },
  {
    id: 'nc.nc_partisan.independent',
    trackSet: 'nc_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'G.S. 163-122(a) makes unaffiliated petitions due at noon on primary day, the Tuesday after the first Monday in March (2 to 8 March), a day no holiday of G.S. 103-4 reaches',
    },
  },
  {
    id: 'nc.nc_nonpartisan.nonpartisan',
    trackSet: 'nc_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'boards of education file in the December window of G.S. 163-106.2 (first Monday to third Friday in December), days no holiday of G.S. 103-4 reaches',
    },
  },
  {
    id: 'nc.nc_municipal.nonpartisan',
    trackSet: 'nc_municipal',
    track: 'nonpartisan',
    rolled: {
      caseId: 'nc-2026-city-council',
      field: 'opensOn',
      unrolled: '2026-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'nc.nc_soil_water.nonpartisan',
    trackSet: 'nc_soil_water',
    track: 'nonpartisan',
    rolled: {
      caseId: 'nc-2026-soil-water-supervisor',
      field: 'closesOn',
      unrolled: '2026-07-03',
      direction: 'next_business_day',
    },
  },
];

/** The office types Chapter 163 nominates at party primaries (G.S. 163-1, 163-106.2). */
const partisanOfficeTypes = [
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'insurance-commissioner',
  'labor-commissioner',
  'state-appellate-judge',
  'trial-judge',
  'district-attorney',
  'state-senate',
  'state-house',
  'county-commission',
  'sheriff',
  'county-treasurer',
  'county-row-other',
];

runStateRulesSuite({
  state: 'NC',
  rules: ncRules,
  fixtures: NC_FIXTURES,
  declaredRules,
  officialHosts: ['ncsbe.gov', 'ncleg.gov'],
  partisanOfficeTypes,
  partyPrimaryExempt: false,
});

function office(
  overrides: Partial<OfficeRef> & Pick<OfficeRef, 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'NC',
    templateKey: 'fixture-office',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const STATE_REP = office({
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'nc_state_general',
  trackSet: 'nc_partisan',
});
const SHERIFF = office({
  templateKey: 'sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKind: 'county',
  partisan: true,
  schedule: 'nc_state_general',
  trackSet: 'nc_partisan',
});
const GOVERNOR = office({
  officeTypeId: 'governor',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'nc_state_general_quadrennial',
  trackSet: 'nc_partisan',
});
const SCHOOL = office({
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'nc_school',
  trackSet: 'nc_nonpartisan',
});
const SOIL_WATER = office({
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'nc_soil_water',
  trackSet: 'nc_soil_water',
});
const SANITARY_DISTRICT = office({
  templateKey: 'sanitary-district-board',
  officeTypeId: 'water-district-board',
  jurisdictionKind: 'special_district',
  schedule: 'nc_sanitary_district',
  trackSet: 'nc_municipal',
});
const DISTRICT_COURT_21 = office({
  templateKey: 'district-court-district-21',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'nc_trial_court',
  trackSet: 'nc_partisan',
});
const COUNCIL = office({ schedule: 'nc_municipal', trackSet: 'nc_municipal' });
const PARTISAN_COUNCIL = office({
  partisan: true,
  schedule: 'nc_municipal_partisan',
  trackSet: 'nc_municipal',
});
const PRIMARY_COUNCIL = office({ schedule: 'nc_municipal_primary', trackSet: 'nc_municipal' });
const RUNOFF_COUNCIL = office({ schedule: 'nc_municipal_runoff', trackSet: 'nc_municipal' });
const PRECINCT_OFFICER = office({
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'nc_no_public_election',
  trackSet: 'nc_partisan',
});

/** A fixture office of each schedule's kind, with the track sets that serve it. */
const SCHEDULE_OFFICES: Readonly<
  Record<string, { office: OfficeRef; trackSets: readonly string[] }>
> = {
  nc_state_general: { office: STATE_REP, trackSets: ['nc_partisan'] },
  nc_state_general_quadrennial: { office: GOVERNOR, trackSets: ['nc_partisan'] },
  nc_municipal: { office: COUNCIL, trackSets: ['nc_municipal'] },
  nc_municipal_partisan: { office: PARTISAN_COUNCIL, trackSets: ['nc_municipal'] },
  nc_municipal_primary: { office: PRIMARY_COUNCIL, trackSets: ['nc_municipal'] },
  nc_municipal_runoff: { office: RUNOFF_COUNCIL, trackSets: ['nc_municipal'] },
  nc_school: { office: SCHOOL, trackSets: ['nc_nonpartisan'] },
  nc_soil_water: { office: SOIL_WATER, trackSets: ['nc_soil_water'] },
  nc_sanitary_district: { office: SANITARY_DISTRICT, trackSets: ['nc_municipal'] },
  nc_trial_court: { office: DISTRICT_COURT_21, trackSets: ['nc_partisan'] },
  nc_no_public_election: { office: PRECINCT_OFFICER, trackSets: [] },
};

function entryFor(schedule: string): { office: OfficeRef; trackSets: readonly string[] } {
  const entry = SCHEDULE_OFFICES[schedule];
  if (entry === undefined) {
    throw new Error(`no fixture office for ${schedule}`);
  }
  return entry;
}

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

const PARTIES = ['democratic', 'green', 'libertarian', 'republican'];
const GENERAL_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;

describe('NC deadline rules: the cases of the state', () => {
  it('holidays are cited', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2028; year++) {
        const cal = ncRules.holidays(year);
        expect(cal.holidays.length).toBeGreaterThan(0);
        for (const holiday of cal.holidays) {
          expect(new URL(holiday.citation.sourceUrl).protocol).toBe('https:');
          expect(holiday.citation.quote.trim()).not.toBe('');
          expect(holiday.date.startsWith(String(year))).toBe(true);
        }
      }
      expect(() => ncRules.holidays(2017)).toThrow(RangeError);
      expect(() => ncRules.holidays(2101)).toThrow(RangeError);
    });
  });

  it('each holiday the rules can meet rolls', async () => {
    await eachZone(() => {
      // The first Friday in July opens municipal filing and closes soil and water filing.
      expect(roll('2025-07-04', 'next_business_day', ncRules.holidays(2025))).toBe('2025-07-07');
      expect(roll('2026-07-03', 'next_business_day', ncRules.holidays(2026))).toBe('2026-07-06');
      // The weekend before a Monday holiday goes back to the Friday.
      expect(roll('2027-07-04', 'previous_business_day', ncRules.holidays(2027))).toBe(
        '2027-07-02',
      );
      for (let year = 2024; year <= 2028; year++) {
        const cal = {
          ...ncRules.holidays(year),
          holidays: [year - 1, year, year + 1].flatMap((y) => ncRules.holidays(y).holidays),
        };
        for (const holiday of ncRules.holidays(year).holidays) {
          const next = roll(holiday.date, 'next_business_day', cal);
          expect(next > holiday.date).toBe(true);
          expect(isBusinessDay(next, cal)).toBe(true);
          if (weekdayOf(holiday.date) === MONDAY) {
            const saturday = daysBefore(holiday.date, 2);
            const friday = roll(saturday, 'previous_business_day', cal);
            expect(friday <= daysBefore(holiday.date, 3)).toBe(true);
          }
        }
      }
    });
  });

  it('3 July 2026 is a North Carolina holiday', async () => {
    await eachZone(() => {
      const dates = ncRules.holidays(2026).holidays.map((h) => h.date);
      expect(dates).toContain('2026-07-03');
      expect(roll('2026-07-03', 'next_business_day', ncRules.holidays(2026))).toBe('2026-07-06');
    });
  });

  it('the holiday list follows G.S. 103-4', async () => {
    await eachZone(() => {
      const dates = ncRules.holidays(2026).holidays.map((h) => h.date);
      expect(dates).toContain('2026-04-03'); // Good Friday
      expect(dates).toContain('2026-09-21'); // Yom Kippur
      expect(dates).toContain('2026-11-03'); // general election day
      expect(ncRules.holidays(2024).holidays.map((h) => h.date)).toContain('2024-10-12'); // Yom Kippur
      expect(ncRules.holidays(2025).holidays.map((h) => h.date)).toContain('2025-10-02'); // Yom Kippur
      expect(ncRules.holidays(2025).holidays.map((h) => h.date)).not.toContain('2025-11-04'); // no general election
      expect(ncRules.holidays(2027).holidays.map((h) => h.date)).toContain('2027-07-05'); // Sunday 4 July
      expect(ncRules.holidays(2027).holidays.map((h) => h.date)).not.toContain('2027-07-02');
    });
  });

  it('the 2026 municipal window opens on Monday 6 July', async () => {
    await eachZone(() => {
      const track = only(ncRules.filingTracks({ office: COUNCIL, contest: GENERAL_2026 }));
      expect(track.opensOn?.value).toBe('2026-07-06');
      expect(track.closesOn.value).toBe('2026-07-17');
      expect(track.closesTime?.value).toBe('12:00');
      expect(track.withdrawalDeadline?.value).toBe('2026-07-14');
      const partisanMuni = {
        ...COUNCIL,
        schedule: 'nc_municipal_partisan',
        partisan: true,
      };
      const primary = ncRules
        .contests({ office: partisanMuni, year: 2027 })
        .find((c) => c.kind === 'primary');
      expect(primary).toBeDefined();
      if (primary !== undefined) {
        const partyTrack = only(ncRules.filingTracks({ office: partisanMuni, contest: primary }));
        expect(partyTrack.track).toBe('party_primary');
        expect(partyTrack.withdrawalDeadline?.value).toBe('2027-07-13');
        expect(partyTrack.withdrawalDeadline?.citation.citation).toBe('N.C.G.S. § 163-106.4');
      }
    });
  });

  it('noon is the closing hour only where the citation says noon', async () => {
    await eachZone(() => {
      let noons = 0;
      for (let year = 2024; year <= 2028; year++) {
        for (const schedule of ncRules.schedules) {
          const entry = entryFor(schedule);
          const offices = schedule === 'nc_state_general' ? [STATE_REP, SHERIFF] : [entry.office];
          for (const base of offices) {
            for (const trackSet of entry.trackSets) {
              const subject = { ...base, trackSet };
              for (const c of ncRules.contests({ office: subject, year })) {
                for (const track of ncRules.filingTracks({ office: subject, contest: c })) {
                  const time = track.closesTime;
                  if (time === null) {
                    continue;
                  }
                  expect(time.value).toBe('12:00');
                  expect(time.citation.quote.toLowerCase()).toContain('noon');
                  noons += 1;
                }
              }
            }
          }
        }
      }
      expect(noons).toBeGreaterThan(0);
      // A soil and water closing moved off a holiday has no hour.
      const rolled = only(ncRules.filingTracks({ office: SOIL_WATER, contest: GENERAL_2026 }));
      expect(rolled.closesTime).toBeNull();
    });
  });

  it('the partisan window does not move', async () => {
    await eachZone(() => {
      for (const year of [2024, 2026, 2028]) {
        const primary = ncRules
          .contests({ office: STATE_REP, year })
          .find((c) => c.kind === 'primary');
        if (primary === undefined) {
          throw new Error(`no ${String(year)} primary`);
        }
        const track = only(ncRules.filingTracks({ office: STATE_REP, contest: primary }));
        const opens = track.opensOn?.value ?? '';
        expect(weekdayOf(opens)).toBe(MONDAY);
        expect(weekdayOf(track.closesOn.value)).toBe(FRIDAY);
        expect(opens.startsWith(`${String(year - 1)}-12-`)).toBe(true);
        expect(track.closesOn.value.startsWith(`${String(year - 1)}-12-`)).toBe(true);
      }
    });
  });

  it('a runoff follows the primary', async () => {
    await eachZone(() => {
      const check = (contests: readonly ContestOut[], citation: string): number => {
        let runoffs = 0;
        for (const runoff of contests) {
          if (runoff.kind !== 'primary_runoff' && runoff.kind !== 'general_runoff') {
            continue;
          }
          runoffs += 1;
          expect(runoff.electsOutright).toBe(false);
          expect(runoff.dateCitation.citation).toBe(citation);
          const before =
            runoff.kind === 'primary_runoff'
              ? contests.find((c) => c.kind === 'primary' && c.party === runoff.party)
              : contests.find((c) => c.kind === 'general');
          if (before === undefined) {
            throw new Error(`no contest before the runoff on ${runoff.date}`);
          }
          expect(before.date < runoff.date).toBe(true);
          if (runoff.kind === 'general_runoff') {
            expect(runoff.party).toBeNull();
          } else {
            expect(PARTIES).toContain(runoff.party);
          }
        }
        return runoffs;
      };
      for (const year of [2026, 2028]) {
        expect(check(ncRules.contests({ office: STATE_REP, year }), 'N.C.G.S. § 163-111(e)')).toBe(
          PARTIES.length,
        );
      }
      // The sheriff is elected for four years, in 2026 and 2030.
      for (const year of [2026, 2030]) {
        expect(check(ncRules.contests({ office: SHERIFF, year }), 'N.C.G.S. § 163-111(e)')).toBe(
          PARTIES.length,
        );
      }
      expect(
        check(ncRules.contests({ office: GOVERNOR, year: 2028 }), 'N.C.G.S. § 163-111(e)'),
      ).toBe(PARTIES.length);
      for (const year of [2025, 2027]) {
        expect(
          check(ncRules.contests({ office: PARTISAN_COUNCIL, year }), 'N.C.G.S. § 163-279(a)(2)'),
        ).toBe(PARTIES.length);
        expect(
          check(ncRules.contests({ office: RUNOFF_COUNCIL, year }), 'N.C.G.S. § 163-279(a)(4)'),
        ).toBe(1);
      }
      // The 10-week second primary is generated only from the text in force from 2024.
      const contests2020 = ncRules.contests({ office: STATE_REP, year: 2020 });
      expect(contests2020.some((c) => c.kind === 'primary_runoff')).toBe(false);
    });
  });

  it('runoffs have no filing tracks', async () => {
    await eachZone(() => {
      let runoffs = 0;
      for (let year = 2024; year <= 2028; year++) {
        for (const schedule of ncRules.schedules) {
          const entry = entryFor(schedule);
          for (const c of ncRules.contests({ office: entry.office, year })) {
            if (c.kind !== 'primary_runoff' && c.kind !== 'general_runoff') {
              continue;
            }
            for (const trackSet of entry.trackSets) {
              runoffs += 1;
              expect(
                ncRules.filingTracks({ office: { ...entry.office, trackSet }, contest: c }),
              ).toEqual([]);
            }
          }
        }
      }
      expect(runoffs).toBeGreaterThan(0);
    });
  });

  it('every schedule and track set answers', async () => {
    await eachZone(() => {
      for (const schedule of ncRules.schedules) {
        const entry = entryFor(schedule);
        for (const year of [2026, 2027]) {
          const contests = ncRules.contests({ office: entry.office, year });
          for (const trackSet of entry.trackSets) {
            for (const c of contests) {
              ncRules.filingTracks({ office: { ...entry.office, trackSet }, contest: c });
              ncRules.certificationDate({ office: entry.office, contest: c });
            }
          }
        }
      }
      for (const trackSet of ncRules.trackSets) {
        expect(Object.values(SCHEDULE_OFFICES).some((e) => e.trackSets.includes(trackSet))).toBe(
          true,
        );
      }
    });
  });

  it('an unknown schedule throws', async () => {
    await eachZone(() => {
      expect(() =>
        ncRules.contests({
          office: office({ schedule: 'nc_nope', trackSet: 'nc_municipal' }),
          year: 2026,
        }),
      ).toThrow(new RangeError('nc: unknown schedule nc_nope'));
      expect(() =>
        ncRules.filingTracks({
          office: office({ schedule: 'nc_municipal', trackSet: 'nc_nope' }),
          contest: GENERAL_2026,
        }),
      ).toThrow(RangeError);
    });
  });

  it('party officers chosen at party meetings have no public election', async () => {
    await eachZone(() => {
      for (const year of [2024, 2025, 2026, 2027, 2028]) {
        expect(ncRules.contests({ office: PRECINCT_OFFICER, year })).toEqual([]);
        expect(
          ncRules.contests({
            office: { ...PRECINCT_OFFICER, officeTypeId: 'party-committee' },
            year,
          }),
        ).toEqual([]);
      }
      expect(partisanOfficeTypes).not.toContain('party-precinct-committee');
      expect(partisanOfficeTypes).not.toContain('party-committee');
    });
  });

  it('elections fall on the years and days the statutes give', async () => {
    await eachZone(() => {
      expect(ncRules.contests({ office: GOVERNOR, year: 2026 })).toEqual([]);
      expect(ncRules.contests({ office: STATE_REP, year: 2027 })).toEqual([]);
      expect(ncRules.contests({ office: COUNCIL, year: 2026 })).toEqual([]);
      expect(ncRules.contests({ office: COUNCIL, year: 2027 }).map((c) => c.date)).toEqual([
        '2027-11-02',
      ]);
      // The partisan municipal primary is the second Tuesday after Labor Day (6 September 2027).
      const partisan = ncRules.contests({ office: PARTISAN_COUNCIL, year: 2027 });
      expect(partisan.filter((c) => c.kind === 'primary').map((c) => c.date)).toEqual(
        PARTIES.map(() => '2027-09-14'),
      );
      expect(partisan.filter((c) => c.kind === 'primary_runoff').map((c) => c.date)).toEqual(
        PARTIES.map(() => '2027-10-05'),
      );
      expect(ncRules.contests({ office: RUNOFF_COUNCIL, year: 2027 }).map((c) => c.date)).toEqual([
        '2027-10-05',
        '2027-11-02',
      ]);
      // School boards are elected at the time of the primary (G.S. 115C-37(a)).
      expect(ncRules.contests({ office: SCHOOL, year: 2028 })).toMatchObject([
        { date: '2028-03-07', kind: 'general', party: null },
      ]);
      for (const c of ncRules.contests({ office: STATE_REP, year: 2028 })) {
        expect([SATURDAY, SUNDAY]).not.toContain(weekdayOf(c.date));
      }
    });
  });

  it('results are final on the canvass days of G.S. 163-182.5', async () => {
    await eachZone(() => {
      expect(ncRules.certificationDate({ office: SHERIFF, contest: GENERAL_2026 })?.value).toBe(
        '2026-11-13',
      );
      expect(ncRules.certificationDate({ office: STATE_REP, contest: GENERAL_2026 })?.value).toBe(
        '2026-11-24',
      );
      expect(
        ncRules.certificationDate({
          office: STATE_REP,
          contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        }),
      ).toBeNull();
      expect(
        ncRules.certificationDate({
          office: SHERIFF,
          contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        })?.value,
      ).toBe('2026-03-13');
    });
  });

  it('county officers are paid what the commissioners fix', async () => {
    await eachZone(() => {
      expect(ncRules.countyPay({ office: SHERIFF, year: 2026 })).toBeNull();
    });
  });
});

/**
 * Raleigh's election years, read by hand from S.L. 2021-56 § 1.8(b) (every seat in even years from
 * 2022, two-year terms) and its charter's section 9(d) as Ordinance (2024) 627 left it: the Mayor, Districts A and B and one at-large seat for four years
 * from November 2026; Districts C, D and E and the other at-large seat for two years in 2026, then
 * for four years from November 2028.
 */
const RALEIGH_YEARS: readonly {
  readonly keys: readonly string[];
  readonly years: readonly number[];
}[] = [
  {
    keys: ['raleigh-mayor', 'raleigh-city-council-district-a', 'raleigh-city-council-district-b'],
    years: [2022, 2024, 2026, 2030],
  },
  {
    keys: [
      'raleigh-city-council-district-c',
      'raleigh-city-council-district-d',
      'raleigh-city-council-district-e',
    ],
    years: [2022, 2024, 2026, 2028, 2032],
  },
  { keys: ['raleigh-city-council-at-large'], years: [2022, 2024, 2026, 2028, 2030, 2032] },
];
const MUNICIPAL_SCHEDULES = [
  'nc_municipal',
  'nc_municipal_partisan',
  'nc_municipal_primary',
  'nc_municipal_runoff',
] as const;

function generalYears(entry: OfficeRef, from: number, to: number): number[] {
  const years: number[] = [];
  for (let year = from; year <= to; year++) {
    const contests = ncRules.contests({ office: entry, year });
    if (contests.some((c) => c.kind === 'general' || c.kind === 'general_runoff')) {
      years.push(year);
    }
  }
  return years;
}

describe('NC municipal offices by template key (D-894, D-895)', () => {
  it('each Raleigh key has contests only in its charter years', async () => {
    await eachZone(() => {
      for (const group of RALEIGH_YEARS) {
        for (const templateKey of group.keys) {
          for (const schedule of MUNICIPAL_SCHEDULES) {
            const entry = office({ templateKey, schedule, trackSet: 'nc_municipal' });
            expect(generalYears(entry, 2022, 2033)).toEqual(group.years);
          }
        }
      }
    });
  });

  it('a keyed even-year election is on the November date of G.S. 163-279', async () => {
    await eachZone(() => {
      const entry = office({
        templateKey: 'raleigh-city-council-district-a',
        schedule: 'nc_municipal_primary',
        trackSet: 'nc_municipal',
      });
      const contests = ncRules.contests({ office: entry, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind])).toEqual([
        ['2026-10-06', 'primary'],
        ['2026-11-03', 'general'],
      ]);
    });
  });

  it('a key with no cycle keeps the odd years of G.S. 163-279', async () => {
    await eachZone(() => {
      for (const templateKey of ['fixture-office', 'greensboro-city-council']) {
        for (const schedule of MUNICIPAL_SCHEDULES) {
          const entry = office({ templateKey, schedule, trackSet: 'nc_municipal' });
          expect(generalYears(entry, 2024, 2031)).toEqual([2025, 2027, 2029, 2031]);
        }
      }
      // Before a key's first cited year the statute's odd years stand.
      const raleigh = office({
        templateKey: 'raleigh-city-council-district-c',
        schedule: 'nc_municipal',
        trackSet: 'nc_municipal',
      });
      expect(generalYears(raleigh, 2017, 2021)).toEqual([2017, 2019, 2021]);
    });
  });

  it('each keyed general cites the charter with an https link and a quote', async () => {
    await eachZone(() => {
      for (const group of RALEIGH_YEARS) {
        for (const templateKey of group.keys) {
          for (const year of group.years) {
            const entry = office({
              templateKey,
              schedule: 'nc_municipal',
              trackSet: 'nc_municipal',
            });
            const general = only(ncRules.contests({ office: entry, year }));
            const citation = general.dateCitation;
            expect(citation.sourceUrl).toMatch(/^https:\/\//);
            expect(citation.citation).toBe(
              year >= 2026
                ? 'Raleigh Charter § 9(d), Ordinance (2024) 627'
                : 'S.L. 2021-56, § 1.8(b)',
            );
            expect(citation.quote).toContain(
              year >= 2026
                ? 'In November 2026'
                : 'Regular municipal elections shall be conducted in 2022',
            );
          }
        }
      }
    });
  });

  it('a keyed even-year office files in the window the 2026 municipal guide publishes', async () => {
    // The State Board's 2026 Municipal Candidate Guide: "Candidate filing for municipalities with
    // even-numbered year elections begins ... on Monday, July 6, 2026, and ends at noon on Friday,
    // July 17, 2026." Copied by hand; not a fixture.
    await eachZone(() => {
      const entry = office({
        templateKey: 'raleigh-city-council-district-a',
        schedule: 'nc_municipal_primary',
        trackSet: 'nc_municipal',
      });
      const primary = ncRules
        .contests({ office: entry, year: 2026 })
        .find((c) => c.kind === 'primary');
      expect(primary).toBeDefined();
      if (primary === undefined) {
        return;
      }
      const track = only(ncRules.filingTracks({ office: entry, contest: primary }));
      expect(track.track).toBe('nonpartisan');
      expect(track.opensOn?.value).toBe('2026-07-06');
      expect(track.closesOn.value).toBe('2026-07-17');
      expect(track.closesTime?.value).toBe('12:00');
    });
  });
});

describe('NC county officers elected for four years', () => {
  const countyOfficer = (templateKey: string, officeTypeId: string): OfficeRef =>
    office({
      templateKey,
      officeTypeId,
      jurisdictionKind: 'county',
      partisan: true,
      schedule: 'nc_state_general',
      trackSet: 'nc_partisan',
    });

  it('a four-year county officer is elected only in the years a source gives its key', async () => {
    await eachZone(() => {
      expect(generalYears(SHERIFF, 2024, 2034)).toEqual([2026, 2030, 2034]);
      for (const templateKey of ['clerk-of-superior-court', 'register-of-deeds', 'coroner']) {
        const entry = countyOfficer(templateKey, 'county-row-other');
        expect(generalYears(entry, 2024, 2034), templateKey).toEqual([]);
        for (let year = 2024; year <= 2034; year++) {
          expect(
            ncRules.contests({ office: entry, year }),
            `${templateKey} ${String(year)}`,
          ).toEqual([]);
        }
      }
      // A sheriff entry under another key has no cited year either.
      expect(generalYears(countyOfficer('fixture-office', 'sheriff'), 2024, 2034)).toEqual([]);
    });
  });

  it("the sheriff's general cites the sheriff's row of G.S. 163-1(a)", async () => {
    await eachZone(() => {
      const general = ncRules
        .contests({ office: SHERIFF, year: 2026 })
        .find((c) => c.kind === 'general');
      expect(general?.date).toBe('2026-11-03');
      expect(general?.dateCitation.citation).toBe('N.C.G.S. § 163-1(a)');
      expect(general?.dateCitation.sourceUrl).toMatch(/^https:\/\//);
      expect(general?.dateCitation.quote).toMatch(/^Sheriff County At the regular election/);
      expect(general?.dateCitation.quote).toContain('preceding the termination');
      expect(ncRules.contests({ office: SHERIFF, year: 2028 })).toEqual([]);
    });
  });

  it('legislators and other biennial offices keep every even year', async () => {
    await eachZone(() => {
      expect(generalYears(STATE_REP, 2024, 2030)).toEqual([2024, 2026, 2028, 2030]);
      const commission = countyOfficer('county-commissioner', 'county-commission');
      expect(generalYears(commission, 2024, 2030)).toEqual([2024, 2026, 2028, 2030]);
    });
  });
});

describe('NC trial judges by template key (D-923)', () => {
  const trialCourt = (templateKey: string): OfficeRef => ({ ...DISTRICT_COURT_21, templateKey });

  it('District Court District 21 is elected every even year from 2020, as G.S. 7A-133(b5) gives', async () => {
    await eachZone(() => {
      expect(generalYears(DISTRICT_COURT_21, 2018, 2030)).toEqual([
        2020, 2022, 2024, 2026, 2028, 2030,
      ]);
      expect(ncRules.contests({ office: DISTRICT_COURT_21, year: 2027 })).toEqual([]);
      const contests = ncRules.contests({ office: DISTRICT_COURT_21, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ...PARTIES.map((party) => ['2026-03-03', 'primary', party]),
        ...PARTIES.map((party) => ['2026-05-12', 'primary_runoff', party]),
        ['2026-11-03', 'general', null],
      ]);
    });
  });

  it('each District 21 general cites the subdivision of G.S. 7A-133(b5) that names its year', async () => {
    await eachZone(() => {
      const citationOf = (year: number): string | undefined =>
        ncRules.contests({ office: DISTRICT_COURT_21, year }).find((c) => c.kind === 'general')
          ?.dateCitation.citation;
      expect(citationOf(2024)).toBe('N.C.G.S. § 7A-133(b5)(1)');
      expect(citationOf(2026)).toBe('N.C.G.S. § 7A-133(b5)(2)');
      const general = ncRules
        .contests({ office: DISTRICT_COURT_21, year: 2028 })
        .find((c) => c.kind === 'general');
      expect(general?.dateCitation.sourceUrl).toMatch(/^https:\/\/www\.ncleg\.gov\//);
      expect(general?.dateCitation.quote).toContain('Anson County');
    });
  });

  it('a trial court with no cited year has no contest', async () => {
    await eachZone(() => {
      for (const templateKey of [
        'superior-court-district-1',
        'superior-court-district-21',
        'district-court-district-16',
        'district-court-district-26',
      ]) {
        for (let year = 2018; year <= 2034; year++) {
          expect(
            ncRules.contests({ office: trialCourt(templateKey), year }),
            `${templateKey} ${String(year)}`,
          ).toEqual([]);
        }
      }
    });
  });

  it('a District 21 seat files in the December window and petitions as a district judge', async () => {
    await eachZone(() => {
      const contests = ncRules.contests({ office: DISTRICT_COURT_21, year: 2026 });
      const primary = contests.find((c) => c.kind === 'primary');
      const general = contests.find((c) => c.kind === 'general');
      expect(primary).toBeDefined();
      expect(general).toBeDefined();
      if (primary === undefined || general === undefined) return;
      const party = only(ncRules.filingTracks({ office: DISTRICT_COURT_21, contest: primary }));
      expect([party.track, party.opensOn?.value, party.closesOn.value]).toEqual([
        'party_primary',
        '2025-12-01',
        '2025-12-19',
      ]);
      const independent = only(
        ncRules.filingTracks({ office: DISTRICT_COURT_21, contest: general }),
      );
      expect(independent.track).toBe('independent');
      expect(
        ncRules.certificationDate({ office: DISTRICT_COURT_21, contest: general })?.value,
      ).toBe('2026-11-24');
    });
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('NC', {
        templateKey: 'register-of-deeds',
        officeTypeId: 'county-row-other',
        jurisdictionKind: 'county',
        partisan: true,
        schedule: 'nc_state_general',
        trackSet: 'nc_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYearsOf(ncRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYearsOf(ncRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of ncRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('NC', {
        templateKey: 'sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKind: 'county',
        partisan: true,
        schedule: 'nc_state_general',
        trackSet: 'nc_partisan',
        termYears: 4,
      });
      const years = [2026, 2028, 2030];
      expect(generalYearsOf(ncRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(ncRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(ncRules, cited, years),
        );
      }
    });
  });
});

describe('result-derived cycles in the other uncited branches (D-942)', () => {
  it('a trial court key with no cited cycle is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('NC', {
        templateKey: 'fixture-district-court-district',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'state',
        partisan: true,
        schedule: 'nc_trial_court',
        trackSet: 'nc_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2024, 4));
      expect(generalYearsOf(ncRules, office, [2026, 2028])).toEqual([]);
      expect(generalYearsOf(ncRules, derived, [2026, 2028])).toEqual([2028]);
    });
  });

  it('municipalYear respects verified cycle rows across municipal schedules while keeping charter cycles authoritative', async () => {
    await eachZone(() => {
      // Cary (nc_municipal_runoff, odd biennial cycle): main election 2027-10-05, runoff 2027-11-02.
      const cary = withDerivedCycle(
        office({
          jurisdictionKey: 'census:131775',
          schedule: 'nc_municipal_runoff',
          trackSet: 'nc_municipal',
          termYears: 4,
        }),
        fixtureDerivedCycle(2025, 2),
      );
      expect(ncRules.contests({ office: cary, year: 2026 })).toEqual([]);
      expect(ncRules.contests({ office: cary, year: 2027 }).map((c) => [c.date, c.kind])).toEqual([
        ['2027-10-05', 'general'],
        ['2027-11-02', 'general_runoff'],
      ]);
      // Quadrennial odd-year runoff city (e.g. New Bern): elected in 2025 and 2029, not 2027.
      const quadRunoff = withDerivedCycle(
        office({
          jurisdictionKey: 'census:202302',
          schedule: 'nc_municipal_runoff',
          trackSet: 'nc_municipal',
          termYears: 4,
        }),
        fixtureDerivedCycle(2025, 4),
      );
      expect(generalYears(quadRunoff, 2025, 2030)).toEqual([2025, 2029]);
      expect(ncRules.contests({ office: quadRunoff, year: 2027 })).toEqual([]);
      expect(
        ncRules.contests({ office: quadRunoff, year: 2029 }).map((c) => [c.date, c.kind]),
      ).toEqual([
        ['2029-10-09', 'general'],
        ['2029-11-06', 'general_runoff'],
      ]);
      // Even-year municipal council (e.g. Montreat): elected in even years only, not odd years.
      const evenMuni = withDerivedCycle(
        office({
          jurisdictionKey: 'census:110044',
          schedule: 'nc_municipal',
          trackSet: 'nc_municipal',
          termYears: 4,
        }),
        fixtureDerivedCycle(2026, 2),
      );
      expect(generalYears(evenMuni, 2025, 2030)).toEqual([2026, 2028, 2030]);
      expect(ncRules.contests({ office: evenMuni, year: 2027 })).toEqual([]);
      const evenContest = only(ncRules.contests({ office: evenMuni, year: 2028 }));
      expect(evenContest.date).toBe('2028-11-07');
      expect(evenContest.dateCitation.sourceUrl).not.toBe(
        evenMuni.derivedCycle?.citation.sourceUrl,
      );
      // Keyed charter cycles (Raleigh) continue to win over any derivedCycle.
      const raleigh = office({
        templateKey: 'raleigh-city-council-district-a',
        schedule: 'nc_municipal_primary',
        trackSet: 'nc_municipal',
        termYears: 4,
      });
      const years = [2024, 2025, 2026, 2027, 2028, 2029, 2030];
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(ncRules, withDerivedCycle(raleigh, cycle), years)).toEqual(
          contestsByYear(ncRules, raleigh, years),
        );
      }
    });
  });
});

describe('notice-of-candidacy tracks require no petition signatures', () => {
  it('sets signatures to none on party primary, school, municipal, and soil-water filings', () => {
    const primary = only(
      ncRules.filingTracks({
        office: office({
          officeTypeId: 'governor',
          jurisdictionKind: 'state',
          schedule: 'nc_state_general',
          trackSet: 'nc_partisan',
        }),
        contest: { date: '2028-03-07', kind: 'primary', party: 'democratic' },
      }),
    );
    expect(primary.signatures?.value).toEqual({ kind: 'none' });
    expect(primary.alternatives).toHaveLength(1);

    const school = only(
      ncRules.filingTracks({
        office: office({
          officeTypeId: 'school-board',
          jurisdictionKind: 'school_district',
          schedule: 'nc_school',
          trackSet: 'nc_nonpartisan',
        }),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    );
    expect(school.signatures?.value).toEqual({ kind: 'none' });

    const municipal = only(
      ncRules.filingTracks({
        office: COUNCIL,
        contest: { date: '2027-11-02', kind: 'general', party: null },
      }),
    );
    expect(municipal.signatures?.value).toEqual({ kind: 'none' });

    const soilWater = only(
      ncRules.filingTracks({
        office: office({
          officeTypeId: 'soil-water-conservation-board',
          jurisdictionKind: 'special_district',
          schedule: 'nc_soil_water',
          trackSet: 'nc_soil_water',
        }),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    );
    expect(soilWater.signatures?.value).toEqual({ kind: 'none' });
  });
});

describe('NC sanitary districts, Wake districts, and quadrennial county boards', () => {
  it('routes all 14 odd-year sanitary and regional water districts to odd years and July filing while keeping soil-water even', async () => {
    await eachZone(() => {
      const quad2021 = ['census:153583', 'census:153582', 'census:153581'];
      const quad2023 = ['census:110179', 'census:198232'];
      const biennialOdd = [
        'census:110129',
        'census:131849',
        'census:131807',
        'census:153479',
        'census:192809',
        'census:131852',
        'census:153501',
        'census:205088',
        'census:110137',
      ];
      for (const unitKey of quad2021) {
        const entry = { ...SANITARY_DISTRICT, jurisdictionKey: unitKey };
        expect(generalYears(entry, 2021, 2030), unitKey).toEqual([2021, 2025, 2029]);
        expect(ncRules.contests({ office: entry, year: 2026 }), unitKey).toEqual([]);
      }
      for (const unitKey of quad2023) {
        const entry = { ...SANITARY_DISTRICT, jurisdictionKey: unitKey };
        expect(generalYears(entry, 2021, 2031), unitKey).toEqual([2023, 2027, 2031]);
        expect(ncRules.contests({ office: entry, year: 2026 }), unitKey).toEqual([]);
      }
      for (const unitKey of biennialOdd) {
        const entry = { ...SANITARY_DISTRICT, jurisdictionKey: unitKey };
        expect(generalYears(entry, 2021, 2029), unitKey).toEqual([2021, 2023, 2025, 2027, 2029]);
        expect(ncRules.contests({ office: entry, year: 2026 }), unitKey).toEqual([]);
      }

      // Odd-year sanitary district filing opens on the first Friday in July 2027.
      const sedgefield = { ...SANITARY_DISTRICT, jurisdictionKey: 'census:153479' };
      const general2027 = only(ncRules.contests({ office: sedgefield, year: 2027 }));
      expect(general2027.date).toBe('2027-11-02');
      expect(general2027.dateCitation.citation).toBe('N.C.G.S. § 163-279(b)');
      const track = only(ncRules.filingTracks({ office: sedgefield, contest: general2027 }));
      expect(track.track).toBe('nonpartisan');
      expect(track.opensOn?.value).toBe('2027-07-02');
      expect(track.closesOn.value).toBe('2027-07-16');
      expect(track.closesTime?.value).toBe('12:00');
      expect(ncRules.certificationDate({ office: sedgefield, contest: general2027 })?.value).toBe(
        '2027-11-12',
      );

      // An unkeyed sanitary district defaults to odd years and honors an even-year derived cycle.
      expect(generalYears(SANITARY_DISTRICT, 2025, 2029)).toEqual([2025, 2027, 2029]);
      const evenDerived = withDerivedCycle(SANITARY_DISTRICT, fixtureDerivedCycle(2024, 2));
      expect(generalYears(evenDerived, 2024, 2028)).toEqual([2024, 2026, 2028]);
      const evenContest = only(ncRules.contests({ office: evenDerived, year: 2026 }));
      expect(evenContest.dateCitation.citation).toBe('N.C.G.S. § 130A-50(f)');

      // Soil and water conservation districts stay on the even-year schedule with June-July filing.
      expect(generalYears(SOIL_WATER, 2024, 2029)).toEqual([2024, 2026, 2028]);
      const soilTrack = only(ncRules.filingTracks({ office: SOIL_WATER, contest: GENERAL_2026 }));
      expect(soilTrack.opensOn?.value).toBe('2026-06-08');
      expect(soilTrack.fee?.value).toEqual({ kind: 'fixed', cents: 500 });
    });
  });

  it('sets Wake County Districts 1, 2, 3, and 7 to 2026/2030 and Districts 4, 5, and 6 to 2024/2028', async () => {
    await eachZone(() => {
      const wakeDistrict = (n: number): OfficeRef =>
        office({
          templateKey: `wake-county-board-of-commissioners-district-${String(n)}`,
          officeTypeId: 'county-commission',
          jurisdictionKind: 'county',
          jurisdictionKey: 'census:194514',
          countyGeoid: '37183',
          partisan: true,
          schedule: 'nc_state_general',
          trackSet: 'nc_partisan',
          termYears: 4,
        });
      for (const n of [1, 2, 3, 7]) {
        expect(generalYears(wakeDistrict(n), 2024, 2034), `District ${String(n)}`).toEqual([
          2026, 2030, 2034,
        ]);
        const general = ncRules
          .contests({ office: wakeDistrict(n), year: 2030 })
          .find((c) => c.kind === 'general');
        expect(general?.date).toBe('2030-11-05');
        expect(general?.dateCitation.citation).toBe('S.L. 2023-30, § 1(d)(2)');
      }
      for (const n of [4, 5, 6]) {
        expect(generalYears(wakeDistrict(n), 2024, 2034), `District ${String(n)}`).toEqual([
          2024, 2028, 2032,
        ]);
        const general = ncRules
          .contests({ office: wakeDistrict(n), year: 2028 })
          .find((c) => c.kind === 'general');
        expect(general?.date).toBe('2028-11-07');
        expect(general?.dateCitation.citation).toBe('S.L. 2023-30, § 1(d)(1)');
      }

      // Inventory-style district keys for Wake County resolve the same cycles.
      const invWake1 = office({
        templateKey: 'county-board-of-commissioners',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        jurisdictionKey: 'census:194514',
        districtKey: 'parent_fallback:census:194514:001',
        countyGeoid: '37183',
        partisan: true,
        schedule: 'nc_state_general',
        trackSet: 'nc_partisan',
      });
      expect(generalYears(invWake1, 2024, 2034)).toEqual([2026, 2030, 2034]);
    });
  });

  it('elects Craven, Jones, and Wilson county boards concurrently every four years (2018, 2022, 2026, 2030)', async () => {
    await eachZone(() => {
      const boards = [
        ['Craven', 'census:205055', '37049'],
        ['Jones', 'census:171102', '37103'],
        ['Wilson', 'census:131691', '37195'],
      ] as const;
      for (const [name, unitKey, geoid] of boards) {
        const byUnit = office({
          templateKey: 'county-board-of-commissioners',
          officeTypeId: 'county-commission',
          jurisdictionKind: 'county',
          jurisdictionKey: unitKey,
          countyGeoid: geoid,
          partisan: true,
          schedule: 'nc_state_general',
          trackSet: 'nc_partisan',
        });
        expect(generalYears(byUnit, 2018, 2034), name).toEqual([2018, 2022, 2026, 2030, 2034]);
        expect(ncRules.contests({ office: byUnit, year: 2028 }), name).toEqual([]);
      }
    });
  });

  it('honors derivedCycle on municipal schedules for October runoffs, quadrennial, and even-year towns', async () => {
    await eachZone(() => {
      const citation = {
        citation: 'State candidate listing (2025)',
        sourceUrl:
          'https://s3.amazonaws.com/dl.ncsbe.gov/Elections/2025/Candidate%20Filing/Candidate_Listing_2025.csv',
        quote: 'TOWN OF CARY TOWN COUNCIL AT-LARGE; term=4',
        validFrom: '2025-11-04',
        validTo: null,
      };

      const cary = office({
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        jurisdictionKey: 'census:131775',
        schedule: 'nc_municipal_runoff',
        trackSet: 'nc_municipal',
        termYears: 4,
        derivedCycle: { first: 2025, every: 2, citation },
      });
      expect(ncRules.contests({ office: cary, year: 2027 }).map((c) => [c.date, c.kind])).toEqual([
        ['2027-10-05', 'general'],
        ['2027-11-02', 'general_runoff'],
      ]);
      expect(ncRules.contests({ office: cary, year: 2026 })).toEqual([]);

      const quadrennial = office({
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'nc_municipal',
        trackSet: 'nc_municipal',
        termYears: 4,
        derivedCycle: { first: 2025, every: 4, citation },
      });
      expect(ncRules.contests({ office: quadrennial, year: 2027 })).toEqual([]);
      expect(ncRules.contests({ office: quadrennial, year: 2029 }).map((c) => c.date)).toEqual([
        '2029-11-06',
      ]);

      const evenYear = office({
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'nc_municipal',
        trackSet: 'nc_municipal',
        termYears: 4,
        derivedCycle: { first: 2026, every: 2, citation },
      });
      expect(ncRules.contests({ office: evenYear, year: 2027 })).toEqual([]);
      expect(ncRules.contests({ office: evenYear, year: 2028 }).map((c) => c.date)).toEqual([
        '2028-11-07',
      ]);

      // Charter-keyed Raleigh offices keep their charter cycle even if a derivedCycle is present.
      const raleighA = office({
        templateKey: 'raleigh-city-council-district-a',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'nc_municipal_primary',
        trackSet: 'nc_municipal',
        termYears: 4,
        derivedCycle: { first: 2025, every: 2, citation },
      });
      expect(ncRules.contests({ office: raleighA, year: 2027 })).toEqual([]);
      expect(generalYears(raleighA, 2026, 2034)).toEqual([2026, 2030, 2034]);

      // municipal-mayor entries wait for a verified derived cycle instead of falling back to odd years.
      const unscheduledMayor = office({
        templateKey: 'municipal-mayor',
        officeTypeId: 'mayor',
        jurisdictionKind: 'city',
        schedule: 'nc_municipal',
        trackSet: 'nc_municipal',
        termYears: null,
        derivedCycle: null,
      });
      expect(ncRules.contests({ office: unscheduledMayor, year: 2027 })).toEqual([]);

      const quadEvenMayor = office({
        templateKey: 'municipal-mayor',
        officeTypeId: 'mayor',
        jurisdictionKind: 'city',
        schedule: 'nc_municipal',
        trackSet: 'nc_municipal',
        termYears: 4,
        derivedCycle: { first: 2026, every: 4, citation },
      });
      expect(ncRules.contests({ office: quadEvenMayor, year: 2027 })).toEqual([]);
      expect(ncRules.contests({ office: quadEvenMayor, year: 2028 })).toEqual([]);
      expect(ncRules.contests({ office: quadEvenMayor, year: 2030 }).map((c) => c.date)).toEqual([
        '2030-11-05',
      ]);
    });
  });
});
