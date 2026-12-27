import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { fixture as GENERAL_2018 } from '../__fixtures__/ca/2018-general.fixtures.ts';
import { fixture as GENERAL_2022 } from '../__fixtures__/ca/2022-general.fixtures.ts';
import { fixture as GENERAL_2026 } from '../__fixtures__/ca/2026-general.fixtures.ts';
import { CA_FAMILY_FIXTURES, CA_FIXTURES } from '../__fixtures__/ca/index.ts';
import { COURT_OF_APPEAL } from '../__fixtures__/ca/offices.ts';
import { FRIDAY, daysBefore, isBusinessDay, roll } from '../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../types.ts';
import { caRules } from './ca.ts';
import { CA_PARTIES, caBaseRules } from './ca/base.ts';
import { COUNTY_EXECUTIVE } from './ca/counties.ts';
import { CA_EQUALIZATION } from './ca/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

/**
 * Every rolled field closes on a fixed weekday that no holiday the module lists can reach: the 88th
 * day before a Tuesday primary is a Friday from 4 to 11 December (March) or 6 to 12 March (June),
 * and the 14th day is a Tuesday from 16 to 23 February (March) or 19 to 25 May (June). The opening
 * days do not move: the Secretary of State's calendars open the window on a holiday (Monday
 * 15 February 2016, 12 February 2018, 11 November 2019), so they are not rolled fields.
 */
const DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ca.ca_voter_nominated.nonpartisan',
    trackSet: 'ca_voter_nominated',
    track: 'nonpartisan',
    // From 2027 (SB 715), Elections Code § 8020(b) closes on the 95th day before a Tuesday
    // primary, a Friday from 27 November to 3 December (March) or 27 February to 5 March (June).
    // Before the presidential primary of Tuesday 2 March 2032, the 95th day is Friday 28 November
    // 2031, the Friday after Thanksgiving (Elections Code § 15), so it rolls to Monday 1 December 2031.
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: FRIDAY }],
      direction: 'next_business_day',
      searchedYears: [2016, 2018, 2020, 2022, 2024, 2026],
      rollCase: { year: 2032, field: 'closesOn', unrolled: '2031-11-28', expected: '2031-12-01' },
      reason:
        'From 2027 Elections Code 8020(b) closes on the 95th day before a Tuesday primary, a Friday that hits the Friday after Thanksgiving before the 2 March 2032 presidential primary; pre-2027 calendars used day 88 and showed no roll.',
    },
  },
  {
    id: 'ca.ca_voter_nominated.write_in',
    trackSet: 'ca_voter_nominated',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Elections Code 8601 closes on the 14th day before a Tuesday primary, a Tuesday from 16 to 23 February or 19 to 25 May, which no holiday the module lists reaches.',
    },
  },
  {
    id: 'ca.ca_party_committee.party_primary',
    trackSet: 'ca_party_committee',
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: FRIDAY }],
      direction: 'next_business_day',
      searchedYears: [2016, 2020, 2024],
      rollCase: { year: 2032, field: 'closesOn', unrolled: '2031-11-28', expected: '2031-12-01' },
      reason:
        'From 2027 Elections Code 8020(b) closes on the 95th day before the presidential primary, a Friday that hits the Friday after Thanksgiving before the 2 March 2032 primary; pre-2027 calendars used day 88 and showed no roll.',
    },
  },
  {
    id: 'ca.ca_judicial.nonpartisan',
    trackSet: 'ca_judicial',
    track: 'nonpartisan',
    rolled: {
      calendarFixed: true,
      fields: ['closesOn'],
      monthDay: '08-15',
      source: {
        url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2026-primary/election-guide/section-07-general-election-calendar.pdf',
        quote:
          '*Deadline falls on a weekend or state holiday; it does not move forward to the next business day.',
      },
      reason:
        'The retention declaration closes on 15 August, the day before August 16 of Cal. Const. art. VI, § 16(d)(1); the Secretary of State marks it as not moving to the next business day (Saturday 15 August 2026).',
    },
  },
  {
    id: 'ca.ca_superior_court.nonpartisan',
    trackSet: 'ca_superior_court',
    track: 'nonpartisan',
    // Pre-2027, day 118 fell in Nov 5–11 or Feb 4–10 (no holiday in 2016–2026). From 2027 (SB 715),
    // day 125 before a Tuesday primary is a Wednesday from 28 October to 3 November (March) or
    // 28 January to 3 February (June), which no holiday of Government Code §§ 6700–6701 reaches.
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'From 2027 Elections Code 8023(a) closes on the 125th day before a Tuesday primary, a Wednesday from 28 October to 3 November or 28 January to 3 February, which no California holiday reaches (and 2016 to 2026 primaries never landed day 118 on a holiday).',
    },
  },
];

// Every office of a voter-nominated primary files on the one nonpartisan track, so the suite gets no
// partisan office type with a party primary and an independent case (PIPE-rules-fixtures rule 2).
const suite: StateSuiteInput = {
  state: 'CA',
  rules: caRules,
  fixtures: CA_FIXTURES,
  declaredRules: DECLARED_RULES,
  officialHosts: [
    'sos.ca.gov',
    'leginfo.legislature.ca.gov',
    'ocvote.gov',
    'sf.gov',
    'santacruzcountyca.gov',
  ],
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
};

describe("every family's fixtures reproduce the published calendars", () => {
  // Every fixture, the families' included, through the composed module under each zone. The
  // statewide family's fixtures hold contests only (its part adds a schedule and no track set), so
  // no family rule is declared; the counties family has no fixture.
  runStateRulesSuite({ ...suite, fixtures: [...CA_FIXTURES, ...CA_FAMILY_FIXTURES] });
});

describe('the base answers as before', () => {
  // The fixtures the module had before the families, through the base alone: the moved body
  // answers exactly as the single module did.
  runStateRulesSuite({ ...suite, rules: caBaseRules });
});

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'CA',
    templateKey: 'state-house',
    officeTypeId: 'state-house',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: false,
    schedule: 'ca_statewide_primary',
    trackSet: 'ca_voter_nominated',
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

function track(tracks: readonly TrackOut[], kind: TrackOut['track']): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: null };

describe('CA rules module', () => {
  it('the 2026 primary window', async () => {
    await eachZone(() => {
      const nonpartisan = track(
        caRules.filingTracks({ office: office({}), contest: PRIMARY_2026 }),
        'nonpartisan',
      );
      expect(nonpartisan.opensOn?.value).toBe('2026-02-09');
      expect(nonpartisan.closesOn.value).toBe('2026-03-06');
      expect(nonpartisan.closesTime?.value).toBe('17:00');
      expect(nonpartisan.closesTime?.citation.quote).toContain('5 p.m.');
    });
  });

  it('a top-two contest has no party', async () => {
    await eachZone(() => {
      for (const year of [2026, 2028, 2030]) {
        const contests = caRules.contests({ office: office({}), year });
        expect(contests.map((c) => c.kind)).toEqual(['primary', 'general']);
        for (const contest of contests) {
          expect(contest.party).toBeNull();
          expect(contest.electsOutright).toBe(false);
          const tracks = caRules.filingTracks({ office: office({}), contest });
          expect(tracks.filter((t) => t.track === 'party_primary')).toEqual([]);
        }
      }
      // The presidential primary is in March, the gubernatorial one in June (Elections Code § 1000).
      expect(caRules.contests({ office: office({}), year: 2028 })[0]?.date).toBe('2028-03-07');
      expect(caRules.contests({ office: office({}), year: 2030 })[0]?.date).toBe('2030-06-04');
    });
  });

  it('county central committees have a party primary', async () => {
    await eachZone(() => {
      const committee = office({
        templateKey: 'county-central-committee',
        officeTypeId: 'party-committee',
        jurisdictionKind: 'party',
        schedule: 'ca_presidential_primary_committee',
        trackSet: 'ca_party_committee',
        termYears: null,
      });
      const contests = caRules.contests({ office: committee, year: 2028 });
      expect(contests.map((c) => c.party)).toEqual([...CA_PARTIES]);
      for (const contest of contests) {
        expect(contest.date).toBe('2028-03-07');
        const primary = track(
          caRules.filingTracks({ office: committee, contest }),
          'party_primary',
        );
        // From 2027 (SB 715): 165th day to 95th day (2027-09-24 to 2027-12-03).
        expect(primary.opensOn?.value).toBe('2027-09-24');
        expect(primary.closesOn.value).toBe('2027-12-03');
      }
      expect(caRules.contests({ office: committee, year: 2026 })).toEqual([]);
    });
  });

  it('no extension track', async () => {
    await eachZone(() => {
      const tracks = caRules.filingTracks({ office: office({}), contest: PRIMARY_2026 });
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
      // The § 8022 extension to the 83rd day is never a track (D-330).
      expect(tracks.some((t) => t.closesOn.value === daysBefore(PRIMARY_2026.date, 83))).toBe(
        false,
      );
      expect(track(tracks, 'nonpartisan').closesOn.value).toBe(daysBefore(PRIMARY_2026.date, 88));
    });
  });

  it('the in-lieu petition is an alternative', async () => {
    await eachZone(() => {
      const in2026 = track(
        caRules.filingTracks({ office: office({}), contest: PRIMARY_2026 }),
        'nonpartisan',
      );
      expect(in2026.alternatives).toHaveLength(1);
      expect(in2026.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
      expect(in2026.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 857 });
      expect(in2026.alternatives[0]?.signatures.citation.citation).toBe(
        'Cal. Elections Code § 8162(b)',
      );
      const primary2028: ContestRef = { date: '2028-03-07', kind: 'primary', party: null };
      const in2028 = track(
        caRules.filingTracks({ office: office({}), contest: primary2028 }),
        'nonpartisan',
      );
      expect(in2028.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 1000 });
      expect(in2028.alternatives[0]?.signatures.citation.citation).toBe(
        'Cal. Elections Code § 8106(a)',
      );
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee = office({
        templateKey: 'calpers-board-member',
        officeTypeId: 'pension-board',
        schedule: 'ca_pension_board',
        trackSet: 'ca_no_filing',
        termYears: 4,
      });
      for (let year = 2026; year <= 2032; year++) {
        expect(caRules.contests({ office: trustee, year })).toEqual([]);
      }
    });
  });

  it('nonpartisan primaries elect a majority winner', async () => {
    await eachZone(() => {
      const sheriff = office({
        templateKey: 'sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKind: 'county',
        schedule: 'ca_county_presidential',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      expect(caRules.contests({ office: sheriff, year: 2024 })).toEqual([]);
      const in2028 = caRules.contests({ office: sheriff, year: 2028 });
      expect(in2028.map((c) => [c.date, c.kind, c.electsOutright])).toEqual([
        ['2028-03-07', 'primary', true],
        ['2028-11-07', 'general', false],
      ]);
      const assessor = office({ ...sheriff, schedule: 'ca_county_primary' });
      expect(caRules.contests({ office: assessor, year: 2026 }).map((c) => c.date)).toEqual([
        '2026-06-02',
        '2026-11-03',
      ]);
      expect(caRules.contests({ office: assessor, year: 2028 })).toEqual([]);
    });
  });

  it('charter-county gubernatorial exceptions keep Los Angeles Sheriff and San Bernardino Sheriff and District Attorney on 2026 and 2030', async () => {
    await eachZone(() => {
      const laSheriff = office({
        templateKey: 'county-sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKind: 'county',
        countyGeoid: '06037',
        schedule: 'ca_county_presidential',
        trackSet: 'ca_local_nonpartisan',
        termYears: null,
      });
      const laDa = office({
        ...laSheriff,
        templateKey: 'county-district-attorney',
        officeTypeId: 'district-attorney',
      });
      const sbSheriff = office({ ...laSheriff, countyGeoid: '06071' });
      const sbDa = office({ ...laDa, countyGeoid: '06071' });
      const alamedaDa = office({ ...laDa, countyGeoid: '06001' });

      for (const [label, target, expectedCitation] of [
        ['LA Sheriff', laSheriff, 'Los Angeles County Charter art. IV, § 13'],
        ['San Bernardino Sheriff', sbSheriff, 'San Bernardino County Charter art. III, § 303'],
        ['San Bernardino DA', sbDa, 'San Bernardino County Charter art. III, § 303'],
      ] as const) {
        expect(caRules.contests({ office: target, year: 2024 }), label).toEqual([]);
        expect(caRules.contests({ office: target, year: 2028 }), label).toEqual([]);
        const in2026 = caRules.contests({ office: target, year: 2026 });
        expect(
          in2026.map((c) => [c.date, c.kind, c.electsOutright]),
          label,
        ).toEqual([
          ['2026-06-02', 'primary', true],
          ['2026-11-03', 'general', false],
        ]);
        expect(in2026[0]?.dateCitation.citation, label).toBe(expectedCitation);
        const in2030 = caRules.contests({ office: target, year: 2030 });
        expect(
          in2030.map((c) => [c.date, c.kind, c.electsOutright]),
          label,
        ).toEqual([
          ['2030-06-04', 'primary', true],
          ['2030-11-05', 'general', false],
        ]);
        expect(in2030[0]?.dateCitation.citation, label).toBe(expectedCitation);
      }

      // Los Angeles County District Attorney (Charter art. IV, § 13) and Alameda County District
      // Attorney (2026 was a short-term fill) stay on the presidential cycle (2028).
      for (const [label, target] of [
        ['LA DA', laDa],
        ['Alameda DA', alamedaDa],
      ] as const) {
        expect(caRules.contests({ office: target, year: 2026 }), label).toEqual([]);
        expect(caRules.contests({ office: target, year: 2030 }), label).toEqual([]);
        expect(
          caRules.contests({ office: target, year: 2028 }).map((c) => [c.date, c.kind]),
          label,
        ).toEqual([
          ['2028-03-07', 'primary'],
          ['2028-11-07', 'general'],
        ]);
      }
    });
  });

  it('district and school elections fall in November of odd years', async () => {
    await eachZone(() => {
      const district = office({
        templateKey: 'healthcare-district-director',
        officeTypeId: 'hospital-district-board',
        jurisdictionKind: 'special_district',
        schedule: 'ca_udel_odd',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      expect(caRules.contests({ office: district, year: 2026 })).toEqual([]);
      const [general] = caRules.contests({ office: district, year: 2027 });
      expect(general?.date).toBe('2027-11-02');
      expect(general?.dateCitation.citation).toBe('Cal. Elections Code § 1303(a)');
      if (general !== undefined) {
        const declaration = track(
          caRules.filingTracks({ office: district, contest: general }),
          'nonpartisan',
        );
        // From 2027 (SB 715): 120th day to 95th day (2027-07-05 to 2027-07-30).
        expect(declaration.opensOn?.value).toBe('2027-07-05');
        expect(declaration.closesOn.value).toBe('2027-07-30');
      }
      const school = office({ ...district, jurisdictionKind: 'school_district' });
      expect(caRules.contests({ office: school, year: 2027 })[0]?.dateCitation.citation).toBe(
        'Cal. Elections Code § 1302(a)',
      );
    });
  });

  it('a city sets its own election date', async () => {
    await eachZone(() => {
      const council = office({
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'ca_local_general',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      for (let year = 2026; year <= 2029; year++) {
        expect(caRules.contests({ office: council, year })).toEqual([]);
      }
    });
  });

  it('the retention declaration closes on 15 August', async () => {
    await eachZone(() => {
      const justice = office({
        templateKey: 'court-of-appeal-justice',
        officeTypeId: 'state-appellate-judge',
        schedule: 'ca_statewide_general',
        trackSet: 'ca_judicial',
        termYears: 12,
      });
      const [general] = caRules.contests({ office: justice, year: 2030 });
      expect(general?.date).toBe('2030-11-05');
      expect(caRules.contests({ office: justice, year: 2028 })).toEqual([]);
      if (general !== undefined) {
        const retention = track(
          caRules.filingTracks({ office: justice, contest: general }),
          'nonpartisan',
        );
        expect(retention.closesOn.value).toBe('2030-08-15');
        expect(retention.opensOn).toBeNull();
      }
    });
  });

  it('the superior court declaration of intention', async () => {
    await eachZone(() => {
      const judge = office({
        templateKey: 'superior-court-judge',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'county',
        schedule: 'ca_judicial',
        trackSet: 'ca_superior_court',
        termYears: 6,
      });
      // Fixtured: the Santa Cruz County checklist for 2 June 2026, "Jan 26 – Feb 4 (E-127 to E-118)",
      // with no hour; the Orange County handbook for 5 June 2018, to February 7, 2018, 5:00 p.m.
      const in2026 = caRules.filingTracks({ office: judge, contest: PRIMARY_2026 });
      expect(in2026.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
      const intention2026 = track(in2026, 'nonpartisan');
      expect(intention2026.opensOn?.value).toBe('2026-01-26');
      expect(intention2026.closesOn.value).toBe('2026-02-04');
      expect(intention2026.closesTime).toBeNull();
      expect(intention2026.closesOn.citation.citation).toBe('Cal. Elections Code § 8023(a)');
      const intention2018 = track(
        caRules.filingTracks({
          office: judge,
          contest: { date: '2018-06-05', kind: 'primary', party: null },
        }),
        'nonpartisan',
      );
      expect(intention2018.opensOn?.value).toBe('2018-01-29');
      expect(intention2018.closesOn.value).toBe('2018-02-07');
      expect(intention2018.closesTime?.value).toBe('17:00');
      expect(intention2018.closesTime?.citation.quote).toContain('5:00 p.m.');
      // Unfixtured (from 2027, SB 715): the primary of 4 June 2030; 134 days before is
      // Monday 21 January, 125 days before Wednesday 30 January.
      const [primary2030, general2030] = caRules.contests({ office: judge, year: 2030 });
      expect(primary2030?.date).toBe('2030-06-04');
      if (primary2030 !== undefined) {
        const intention2030 = track(
          caRules.filingTracks({ office: judge, contest: primary2030 }),
          'nonpartisan',
        );
        expect(intention2030.opensOn?.value).toBe('2030-01-21');
        expect(intention2030.closesOn.value).toBe('2030-01-30');
      }
      // The general files nothing, and a judge with no stated term has no contest (D-923).
      if (general2030 !== undefined) {
        expect(caRules.filingTracks({ office: judge, contest: general2030 })).toEqual([]);
      }
      expect(
        caRules.contests({ office: office({ ...judge, termYears: null }), year: 2030 }),
      ).toEqual([]);
      // A superior court judge named on the judicial track set files the same way.
      expect(
        caRules.filingTracks({
          office: office({ ...judge, trackSet: 'ca_judicial' }),
          contest: PRIMARY_2026,
        }),
      ).toEqual(in2026);
    });
  });

  it('the 2032 primary close rolls off the Friday after Thanksgiving under SB 715', async () => {
    await eachZone(() => {
      // Tuesday 2 March 2032: the 95th day before is Friday 28 November 2031 (day after Thanksgiving).
      const primary2032: ContestRef = { date: '2032-03-02', kind: 'primary', party: null };
      const main = track(
        caRules.filingTracks({ office: office({}), contest: primary2032 }),
        'nonpartisan',
      );
      expect(main.opensOn?.value).toBe('2031-11-03');
      expect(main.closesOn.value).toBe('2031-12-01');
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      for (let year = 2026; year <= 2028; year++) {
        const calendar = caRules.holidays(year);
        expect(calendar.state).toBe('CA');
        for (const holiday of calendar.holidays) {
          expect(holiday.citation.sourceUrl.startsWith('https://')).toBe(true);
          expect(holiday.citation.quote.trim()).not.toBe('');
          expect(holiday.date.startsWith(`${String(year)}-`)).toBe(true);
        }
      }
      const dates = caRules.holidays(2026).holidays.map((h) => h.date);
      // Friday after Thanksgiving (Elections Code § 15), Native American Day (fourth Friday in September).
      expect(dates).toContain('2026-11-27');
      expect(dates).toContain('2026-09-25');
      // Lincoln Day, 12 February 2028, is a Saturday: § 6701(a) moves only Sunday holidays.
      expect(caRules.holidays(2028).holidays.map((h) => h.date)).toContain('2028-02-12');
      // Veterans Day 2028 is a Saturday: § 6701(b) makes the Friday before a holiday.
      expect(caRules.holidays(2028).holidays.map((h) => h.date)).toContain('2028-11-10');
      // July 4, 2027 is a Sunday: § 6701(a) makes the Monday after a holiday.
      expect(caRules.holidays(2027).holidays.map((h) => h.date)).toContain('2027-07-05');
    });
  });

  it('a deadline on a holiday moves to the next business day (Elections Code § 15)', async () => {
    await eachZone(() => {
      const cal = caRules.holidays(2026);
      expect(isBusinessDay('2026-11-27', cal)).toBe(false);
      expect(roll('2026-11-26', 'next_business_day', cal)).toBe('2026-11-30');
      expect(roll('2026-03-31', 'next_business_day', cal)).toBe('2026-04-01');
    });
  });

  it('every schedule and track set answers, and an unknown one throws', async () => {
    await eachZone(() => {
      for (const schedule of caRules.schedules) {
        expect(() => caRules.contests({ office: office({ schedule }), year: 2026 })).not.toThrow();
      }
      for (const trackSet of caRules.trackSets) {
        expect(() =>
          caRules.filingTracks({ office: office({ trackSet }), contest: PRIMARY_2026 }),
        ).not.toThrow();
      }
      expect(() =>
        caRules.contests({ office: office({ schedule: 'ca_nonexistent' }), year: 2026 }),
      ).toThrow(new RangeError('ca: unknown schedule ca_nonexistent'));
      expect(() => caRules.holidays(2014)).toThrow(RangeError);
    });
  });

  it('county pay is left to each county', () => {
    expect(
      caRules.countyPay({ office: office({ officeTypeId: 'sheriff' }), year: 2026 }),
    ).toBeNull();
  });
});

describe('CA run plans', () => {
  const GENERIC = [
    'check_eligibility',
    'choose_ballot_line',
    'collect_signatures',
    'prepare_declaration',
    'register_committee',
    'pay_filing_fee',
    'file_paperwork',
    'confirm_on_ballot',
  ];

  it('run plan for a voter-nominated filer', () => {
    const t = caRules.runPlan('state-house', 'nonpartisan', '2026-02-09');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'CA');
    expect(t.steps.map((s) => s.id)).toEqual(GENERIC);
    // Nomination papers are delivered with the declaration by 5 p.m. on the 88th day (§ 8020(b)).
    expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(t.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toContain('88th day');
  });

  it('run plan for a local nonpartisan filer', () => {
    const t = caRules.runPlan('city-council', 'nonpartisan', '2026-02-09');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'CA');
    expect(t.steps.map((s) => s.id)).toEqual(GENERIC);
    expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(t.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Cal. Elections Code § 10510(a); Cal. Elections Code § 13106',
    );
  });

  it('county, school and appellate court filers are told their offices are nonpartisan', () => {
    const ballotLine = (officeTypeId: string, on: string) =>
      caRules
        .runPlan(officeTypeId, 'nonpartisan', on)
        ?.steps.find((s) => s.id === 'choose_ballot_line')?.note;
    const voterNominated = caRules.runPlan('state-house', 'nonpartisan', '2026-02-09');

    // A county supervisor, in the 2026 primary's nomination window (art. II, § 6(a)).
    const supervisor = caRules.runPlan('county-commission', 'nonpartisan', '2026-02-09');
    expect(supervisor).not.toBeNull();
    if (supervisor === null) {
      return;
    }
    assertRunPlanTemplate(supervisor, 'CA');
    const line = supervisor.steps.find((s) => s.id === 'choose_ballot_line')?.note;
    expect(line?.ruleCitation).toBe('Cal. Const. art. II, § 6(a)');
    expect(line?.quote).toContain('All judicial, school, county, and city offices');
    expect(line?.quote).not.toContain('voter-nomination');
    // Only the ballot line differs from the voter-nominated filer's plan.
    expect(supervisor.steps.filter((s) => s.id !== 'choose_ballot_line')).toEqual(
      voterNominated?.steps.filter((s) => s.id !== 'choose_ballot_line'),
    );

    // A Court of Appeal justice, in the retention declaration's month (art. VI, § 16(d)(1)).
    const justice = caRules.runPlan('state-appellate-judge', 'nonpartisan', '2026-08-01');
    expect(justice).not.toBeNull();
    if (justice !== null) {
      assertRunPlanTemplate(justice, 'CA');
    }
    expect(ballotLine('state-appellate-judge', '2026-08-01')).toEqual(line);

    // Every other county office type and the county superintendent of schools, likewise.
    for (const officeTypeId of [
      'county-executive',
      'sheriff',
      'district-attorney',
      'county-assessor',
      'county-clerk',
      'county-treasurer',
      'county-row-other',
      'school-superintendent',
      'state-education-board',
    ]) {
      expect(ballotLine(officeTypeId, '2026-02-09'), officeTypeId).toEqual(line);
    }
    // No judicial, school, county or city filer is told the voter-nominated primary's section.
    for (const officeTypeId of [
      'trial-judge',
      'school-board',
      'community-college-board',
      'city-council',
      'mayor',
      'city-officer',
    ]) {
      expect(ballotLine(officeTypeId, '2026-02-09')?.ruleCitation, officeTypeId).not.toBe(
        'Cal. Const. art. II, § 5(a)',
      );
    }

    // Congress, the Legislature and the state constitutional officers other than the Superintendent
    // keep the voter-nominated primary's section (art. II, § 5(a)).
    for (const officeTypeId of [
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
      'insurance-commissioner',
    ]) {
      const kept = ballotLine(officeTypeId, '2026-02-09');
      expect(kept?.ruleCitation, officeTypeId).toBe('Cal. Const. art. II, § 5(a)');
      expect(kept?.quote, officeTypeId).toContain('voter-nomination primary election');
    }
  });

  it('run plan for a county central committee filer', () => {
    const t = caRules.runPlan('party-committee', 'party_primary', '2026-02-09');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'CA');
    expect(t.steps.map((s) => s.id)).toEqual(GENERIC.filter((id) => id !== 'register_committee'));
  });

  it('run plan for a superior court filer', () => {
    const t = caRules.runPlan('trial-judge', 'nonpartisan', '2026-01-26');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'CA');
    expect(t.steps.map((s) => s.id)).toEqual(GENERIC);
    // The declaration of intention and the fee by the track's close (the 118th day, § 8023(a) and
    // § 8105(b)); the nomination papers and the declaration of candidacy by the 88th day (§ 8020).
    expect(t.steps.map((s) => [s.id, s.anchor, s.offsetDays])).toEqual([
      ['check_eligibility', null, 0],
      ['choose_ballot_line', null, 0],
      ['collect_signatures', 'election_date', -88],
      ['prepare_declaration', 'closes_on', 0],
      ['register_committee', null, 0],
      ['pay_filing_fee', 'closes_on', 0],
      ['file_paperwork', 'election_date', -88],
      ['confirm_on_ballot', null, 0],
    ]);
    const byId = new Map(t.steps.map((s) => [s.id, s]));
    expect(byId.get('collect_signatures')?.ruleCitation).toBe('Cal. Elections Code § 8020');
    expect(byId.get('file_paperwork')?.note?.quote).toContain('E-113 – E-88');
    expect(byId.get('prepare_declaration')?.note?.ruleCitation).toBe(
      'Cal. Elections Code § 8023(a); Cal. Elections Code § 13106',
    );
    expect(byId.get('pay_filing_fee')?.note?.ruleCitation).toBe('Cal. Elections Code § 8105(b)');
    // Before the cited guide's text, no state template.
    expect(caRules.runPlan('trial-judge', 'nonpartisan', '2020-03-03')).toBeNull();
  });

  it('the Superintendent of Public Instruction is told the office is nonpartisan, not voter-nominated', () => {
    const t = caRules.runPlan('state-education-board', 'nonpartisan', '2026-02-09');
    expect(t).not.toBeNull();
    if (t === null) {
      return;
    }
    assertRunPlanTemplate(t, 'CA');
    expect(t.steps.map((s) => s.id)).toEqual(GENERIC);
    const line = t.steps.find((s) => s.id === 'choose_ballot_line')?.note;
    expect(line?.ruleCitation).toBe('Cal. Const. art. II, § 6(a)');
    expect(line?.quote).toContain('including the Superintendent of Public Instruction');
    expect(line?.quote).not.toContain('voter-nomination');
    // Every other step is the statewide filer's (§ 8020's nomination papers by the 88th day).
    const statewide = caRules.runPlan('statewide-executive-other', 'nonpartisan', '2026-02-09');
    expect(t.steps.filter((s) => s.id !== 'choose_ballot_line')).toEqual(
      statewide?.steps.filter((s) => s.id !== 'choose_ballot_line'),
    );
    // A voter-nominated statewide office keeps the voter-nominated primary's section.
    expect(statewide?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Cal. Const. art. II, § 5(a)',
    );
  });

  it('no template before the cited text and none for an unknown track', () => {
    expect(caRules.runPlan('state-house', 'nonpartisan', '2023-12-31')).toBeNull();
    expect(caRules.runPlan('state-house', 'independent', '2026-02-09')).toBeNull();
  });
});

describe('CA fixtures', () => {
  it('no computed 2028 date in a fixture', () => {
    // The 2028 primary's window, 113 to 88 days before 7 March 2028, is computed (D-380).
    const text = JSON.stringify(CA_FIXTURES);
    expect(CA_FIXTURES.length).toBeGreaterThan(0);
    expect(text).not.toContain('2027-11-15');
    expect(text).not.toContain('2027-12-10');
  });
});

describe('CA family parts', () => {
  // The families' "Cases for the state test": the composition and the offices the parts elect.
  const boardMember = office({
    templateKey: 'board-of-equalization',
    officeTypeId: 'statewide-executive-other',
    schedule: CA_EQUALIZATION,
    termYears: 4,
  });
  const countyExecutive = office({
    templateKey: 'los-angeles-county-executive',
    officeTypeId: 'county-executive',
    jurisdictionKind: 'county',
    countyGeoid: '06037',
    schedule: COUNTY_EXECUTIVE,
    trackSet: 'ca_local_nonpartisan',
    termYears: 4,
  });
  const contestDates = (o: OfficeRef, year: number) =>
    caRules
      .contests({ office: o, year })
      .map((c) => `${c.date} ${c.kind} ${String(c.electsOutright)}`);

  it('the composed module declares each family schedule once, after the base', () => {
    expect(caRules.schedules).toEqual([
      ...caBaseRules.schedules,
      CA_EQUALIZATION,
      COUNTY_EXECUTIVE,
    ]);
    expect(caRules.trackSets).toEqual(caBaseRules.trackSets);
    expect(caRules.holidays(2026)).toEqual(caBaseRules.holidays(2026));
  });

  it('the Board of Equalization is elected in gubernatorial years', async () => {
    await eachZone(() => {
      // Elections Code § 1000(d), (e): the first Tuesday after the first Monday in June and November.
      expect(contestDates(boardMember, 2026)).toEqual([
        '2026-06-02 primary false',
        '2026-11-03 general false',
      ]);
      expect(contestDates(boardMember, 2028)).toEqual([]);
    });
  });

  it('the Board of Equalization files with the district fee, signers and in-lieu count', async () => {
    await eachZone(() => {
      // Elections Code § 8103(a)(2): one percent for a member of the State Board of Equalization;
      // § 8062(a)(2): 40 to 60 signers; the Secretary of State's 2026 table (§ 8162(b)): "Member,
      // State Board of Equalization (All Districts) $184,447 $1,844.47 (1%) 4,743".
      const board = track(
        caRules.filingTracks({ office: boardMember, contest: PRIMARY_2026 }),
        'nonpartisan',
      );
      expect(board.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(board.fee?.citation.citation).toBe('Cal. Elections Code § 8103(a)(2)');
      expect(board.signatures?.value).toEqual({ kind: 'range', min: 40, max: 60 });
      expect(board.signatures?.citation.citation).toBe('Cal. Elections Code § 8062(a)(2)');
      expect(board.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'fixed', count: 4743 }],
      ]);
      expect(board.alternatives[0]?.signatures.citation.citation).toBe(
        'Cal. Elections Code § 8162(b)',
      );
      expect(board.alternatives[0]?.signatures.citation.quote).toContain(
        'Member, State Board of Equalization (All Districts) $184,447 $1,844.47 (1%) 4,743',
      );
      // After § 8162 is repealed, § 8106(a) as quoted states no count for the Board.
      const primary2030: ContestRef = { date: '2030-06-04', kind: 'primary', party: null };
      expect(
        track(caRules.filingTracks({ office: boardMember, contest: primary2030 }), 'nonpartisan')
          .alternatives,
      ).toEqual([]);
      // Another statewide office keeps § 8103(a)(1)'s two percent, § 8062(a)(1)'s 65 to 100 and
      // the table's 6,000.
      const governor = track(
        caRules.filingTracks({
          office: office({
            templateKey: 'governor',
            officeTypeId: 'governor',
            termYears: 4,
          }),
          contest: PRIMARY_2026,
        }),
        'nonpartisan',
      );
      expect(governor.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 2 });
      expect(governor.signatures?.value).toEqual({ kind: 'range', min: 65, max: 100 });
      expect(governor.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 6000 });
    });
  });

  it('the Los Angeles County Executive is elected in presidential years from 2028', async () => {
    await eachZone(() => {
      // Charter art. III-B, § 11.2 and Elections Code § 8140: a majority at the March primary elects.
      expect(contestDates(countyExecutive, 2026)).toEqual([]);
      expect(contestDates(countyExecutive, 2028)).toEqual([
        '2028-03-07 primary true',
        '2028-11-07 general false',
      ]);
      // Both file on the base's track sets.
      expect(
        caRules
          .filingTracks({ office: boardMember, contest: PRIMARY_2026 })
          .map((t) => [t.track, t.opensOn?.value, t.closesOn.value]),
      ).toEqual([
        ['nonpartisan', '2026-02-09', '2026-03-06'],
        ['write_in', '2026-04-06', '2026-05-19'],
      ]);
    });
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('CA', {
        templateKey: 'state-house',
        officeTypeId: 'state-house',
        jurisdictionKind: 'state',
        schedule: 'ca_statewide_primary',
        trackSet: 'ca_voter_nominated',
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(caRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(caRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of caRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('CA', {
        templateKey: 'state-house',
        officeTypeId: 'state-house',
        jurisdictionKind: 'state',
        schedule: 'ca_statewide_primary',
        trackSet: 'ca_voter_nominated',
        termYears: 2,
      });
      const years = [2024, 2026, 2028];
      expect(generalYears(caRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(caRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(caRules, cited, years),
        );
      }
    });
  });
});

describe('California appellate retention through the composed module', () => {
  // The courts family changed the base (D-942, O-E), not a part: the composed module answers each
  // general-election fixture's appellate question as a retention contest with its declaration.
  it('retention contests are retention', async () => {
    await eachZone(() => {
      for (const fixture of [GENERAL_2018, GENERAL_2022, GENERAL_2026]) {
        for (const published of fixture.contests) {
          const justice = fixtureOffice('CA', published.office, published.id);
          const contests = caRules.contests({ office: justice, year: published.year });
          expect(
            contests.map(({ date, kind, party }) => ({ date, kind, party })),
            published.id,
          ).toEqual(published.expect);
          expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
            ['retention', null, false],
          ]);
        }
        for (const published of fixture.cases) {
          const justice = fixtureOffice('CA', published.office, published.id);
          const tracks = caRules.filingTracks({ office: justice, contest: published.contest });
          expect(
            tracks.map((t) => ({ track: t.track, closesOn: t.closesOn.value })),
            published.id,
          ).toEqual(published.expect);
          expect(tracks[0]?.whereToFile?.value).toBe('the Secretary of State');
        }
      }
    });
  });

  it('no retention without an anchored year', async () => {
    await eachZone(() => {
      // Cal. Const. art. VI, § 16(a): the gubernatorial general only; none in 2024, 2025 or 2028.
      const justice = fixtureOffice('CA', COURT_OF_APPEAL, 'composed-retention');
      for (const year of [2024, 2025, 2027, 2028]) {
        expect(caRules.contests({ office: justice, year }), String(year)).toEqual([]);
      }
    });
  });
});

describe('California statutory filing fees and district withdrawals', () => {
  it('applies Elections Code § 8104 to county offices, superior court judges, and county central committees', async () => {
    await eachZone(() => {
      const assessor = office({
        templateKey: 'county-assessor',
        officeTypeId: 'county-assessor',
        jurisdictionKind: 'county',
        schedule: 'ca_county_primary',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
        payAnnualCents: 20_000_000,
      });
      const assessorTracks = caRules.filingTracks({ office: assessor, contest: PRIMARY_2026 });
      const assessorMain = track(assessorTracks, 'nonpartisan');
      expect(assessorMain.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(assessorMain.fee?.citation).toMatchObject({
        citation: 'Cal. Elections Code § 8104(b)',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=8104',
        validFrom: '1995-01-01',
      });

      const superior = office({
        templateKey: 'superior-court-alameda',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'county',
        schedule: 'ca_judicial',
        trackSet: 'ca_superior_court',
        termYears: 6,
      });
      const superiorMain = track(
        caRules.filingTracks({ office: superior, contest: PRIMARY_2026 }),
        'nonpartisan',
      );
      expect(superiorMain.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(superiorMain.fee?.citation.citation).toBe('Cal. Elections Code § 8104(b)');
      expect(superiorMain.signatures?.value).toEqual({ kind: 'range', min: 20, max: 40 });

      const sfSuperior = office({
        ...superior,
        templateKey: 'superior-court-san-francisco',
        jurisdictionKind: 'state',
      });
      const sfMain = track(
        caRules.filingTracks({ office: sfSuperior, contest: PRIMARY_2026 }),
        'nonpartisan',
      );
      expect(sfMain.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(sfMain.signatures?.value).toEqual({ kind: 'range', min: 20, max: 40 });

      const committee = office({
        templateKey: 'county-central-committee',
        officeTypeId: 'party-committee',
        jurisdictionKind: 'party',
        schedule: 'ca_presidential_primary_committee',
        trackSet: 'ca_party_committee',
        termYears: null,
      });
      const committeeTrack = track(
        caRules.filingTracks({
          office: committee,
          contest: { date: '2028-03-07', kind: 'primary', party: 'democratic' },
        }),
        'party_primary',
      );
      expect(committeeTrack.fee?.value).toEqual({ kind: 'none' });
      expect(committeeTrack.fee?.citation.citation).toBe('Cal. Elections Code § 8104(a)');
    });
  });

  it('applies Elections Code § 8103(a) to Supreme Court and Court of Appeal retention filings', async () => {
    await eachZone(() => {
      const retention2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };
      const supreme = office({
        templateKey: 'supreme-court',
        officeTypeId: 'state-appellate-judge',
        jurisdictionKind: 'state',
        schedule: 'ca_statewide_general',
        trackSet: 'ca_judicial',
        termYears: 12,
      });
      const supremeTrack = track(
        caRules.filingTracks({ office: supreme, contest: retention2026 }),
        'nonpartisan',
      );
      expect(supremeTrack.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 2 });
      expect(supremeTrack.fee?.citation.citation).toBe('Cal. Elections Code § 8103(a)(1)');
      expect(supremeTrack.signatures?.value).toEqual({ kind: 'none' });
      expect(supremeTrack.signatures?.citation.citation).toBe('Cal. Const. art. VI, § 16(d)(1)');

      const appeal = office({
        ...supreme,
        templateKey: 'court-of-appeal-district-1',
      });
      const appealTrack = track(
        caRules.filingTracks({ office: appeal, contest: retention2026 }),
        'nonpartisan',
      );
      expect(appealTrack.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(appealTrack.fee?.citation.citation).toBe('Cal. Elections Code § 8103(a)(2)');
      expect(appealTrack.signatures?.value).toEqual({ kind: 'none' });
    });
  });

  it('records write-in fee exemption (§ 8604) and UDEL withdrawal deadline (§ 10510(a))', async () => {
    await eachZone(() => {
      const stateWriteIn = track(
        caRules.filingTracks({ office: office({}), contest: PRIMARY_2026 }),
        'write_in',
      );
      expect(stateWriteIn.fee?.value).toEqual({ kind: 'none' });
      expect(stateWriteIn.signatures?.value).toEqual({ kind: 'range', min: 40, max: 60 });
      expect(stateWriteIn.signatures?.citation.citation).toBe('Cal. Elections Code § 8062(a)(2)');
      expect(stateWriteIn.fee?.citation).toMatchObject({
        citation: 'Cal. Elections Code § 8604',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=8604',
      });

      const school = office({
        templateKey: 'school-board-member',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        schedule: 'ca_udel_odd',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      const udelTracks = caRules.filingTracks({
        office: school,
        contest: { date: '2027-11-02', kind: 'general', party: null },
      });
      const udelMain = track(udelTracks, 'nonpartisan');
      expect(udelMain.closesOn.value).toBe('2027-07-30');
      expect(udelMain.withdrawalDeadline?.value).toBe('2027-07-30');
      expect(udelMain.withdrawalDeadline?.citation.citation).toBe('Cal. Elections Code § 10510(a)');
      expect(track(udelTracks, 'write_in').fee?.value).toEqual({ kind: 'none' });
    });
  });

  it('applies 2027 SB 715, SB 1431, and SB 1394 rules while preserving pre-2027 dates', async () => {
    await eachZone(() => {
      // (a) November 2027 UDEL & school & city elections: 120–95 days (2027-07-05 to 2027-07-30).
      const nov2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
      const district = office({
        templateKey: 'healthcare-district-director',
        officeTypeId: 'hospital-district-board',
        jurisdictionKind: 'special_district',
        schedule: 'ca_udel_odd',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      const districtTrack = track(
        caRules.filingTracks({ office: district, contest: nov2027 }),
        'nonpartisan',
      );
      expect(districtTrack.opensOn?.value).toBe('2027-07-05');
      expect(districtTrack.closesOn.value).toBe('2027-07-30');
      expect(districtTrack.withdrawalDeadline?.value).toBe('2027-07-30');
      expect(districtTrack.closesOn.citation.citation).toBe('Cal. Elections Code § 10510(a)');

      const school = office({
        templateKey: 'school-board-member',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        schedule: 'ca_udel_odd',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      const schoolTrack = track(
        caRules.filingTracks({ office: school, contest: nov2027 }),
        'nonpartisan',
      );
      expect(schoolTrack.opensOn?.value).toBe('2027-07-05');
      expect(schoolTrack.closesOn.value).toBe('2027-07-30');
      expect(schoolTrack.closesOn.citation.citation).toBe('Cal. Elections Code § 10603(a)');

      const city = office({
        templateKey: 'city-council',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'ca_local_general',
        trackSet: 'ca_local_nonpartisan',
        termYears: 4,
      });
      const cityTrack2027 = track(
        caRules.filingTracks({ office: city, contest: nov2027 }),
        'nonpartisan',
      );
      expect(cityTrack2027.opensOn?.value).toBe('2027-07-05');
      expect(cityTrack2027.closesOn.value).toBe('2027-07-30');
      expect(cityTrack2027.closesOn.citation.citation).toBe('Cal. Elections Code § 10220');
      expect(cityTrack2027.whereToFile?.value).toBe('the city elections official');

      // (b) March 2028 primary: 120–95 days (2027-11-08 to 2027-12-03) and fixed minimum signatures.
      const primary2028: ContestRef = { date: '2028-03-07', kind: 'primary', party: null };
      const assembly2028 = track(
        caRules.filingTracks({ office: office({}), contest: primary2028 }),
        'nonpartisan',
      );
      expect(assembly2028.opensOn?.value).toBe('2027-11-08');
      expect(assembly2028.closesOn.value).toBe('2027-12-03');
      expect(assembly2028.signatures?.value).toEqual({ kind: 'fixed', count: 40 });
      expect(assembly2028.signatures?.citation.quote).toContain('at least 40');

      // Superior court judge declaration of intention in 2028: 134–125 days (2027-10-25 to 2027-11-03).
      const judge = office({
        templateKey: 'superior-court-judge',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'county',
        schedule: 'ca_judicial',
        trackSet: 'ca_superior_court',
        termYears: 6,
      });
      const judge2028 = track(
        caRules.filingTracks({ office: judge, contest: primary2028 }),
        'nonpartisan',
      );
      expect(judge2028.opensOn?.value).toBe('2027-10-25');
      expect(judge2028.closesOn.value).toBe('2027-11-03');
      expect(judge2028.signatures?.value).toEqual({ kind: 'fixed', count: 20 });

      // (c) Pre-2027 (2026) elections preserve the old 113–88 / 127–118 windows and ranges.
      const assembly2026 = track(
        caRules.filingTracks({ office: office({}), contest: PRIMARY_2026 }),
        'nonpartisan',
      );
      expect(assembly2026.opensOn?.value).toBe('2026-02-09');
      expect(assembly2026.closesOn.value).toBe('2026-03-06');
      expect(assembly2026.signatures?.value).toEqual({ kind: 'range', min: 40, max: 60 });

      const nov2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const cityTrack2026 = track(
        caRules.filingTracks({ office: city, contest: nov2026 }),
        'nonpartisan',
      );
      expect(cityTrack2026.opensOn?.value).toBe('2026-07-13');
      expect(cityTrack2026.closesOn.value).toBe('2026-08-07');

      // 2027+ holidays move Farmworkers Day to April 10 and add Sylvia Mendez Day on April 14.
      const dates2026 = caRules.holidays(2026).holidays.map((h) => h.date);
      expect(dates2026).toContain('2026-03-31');
      expect(dates2026).not.toContain('2026-04-10');
      expect(dates2026).not.toContain('2026-04-14');

      const dates2027 = caRules.holidays(2027).holidays.map((h) => h.date);
      expect(dates2027).not.toContain('2027-03-31');
      expect(dates2027).toContain('2027-04-10');
      expect(dates2027).toContain('2027-04-14');

      // 2027+ run plans reflect the 95th-day close.
      const judgePlan2027 = caRules.runPlan('trial-judge', 'nonpartisan', '2027-10-25');
      expect(judgePlan2027).not.toBeNull();
      if (judgePlan2027 !== null) {
        assertRunPlanTemplate(judgePlan2027, 'CA');
        expect(judgePlan2027.steps.find((s) => s.id === 'file_paperwork')?.offsetDays).toBe(-95);
      }
      const statePlan2027 = caRules.runPlan('state-house', 'nonpartisan', '2027-11-08');
      expect(
        statePlan2027?.steps.find((s) => s.id === 'collect_signatures')?.note?.quote,
      ).toContain('95th day');
    });
  });
});
