// Maryland's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (General Provisions § 1-111, Election Law § 1-301(b)), the cases
// the courts and party families left to the state test among them, and the Maryland cases through
// the composed module. Every expected date is written by hand from the cited sections and the State
// Board of Elections' published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MD_COUNTIES_STATE_TEST_CASES,
  MD_COURTS_FIXTURES,
  MD_COURTS_STATE_TEST_CASES,
  MD_FIXTURES,
  MD_PARTY_FIXTURES,
  MD_PARTY_STATE_TEST_CASES,
  MD_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../__fixtures__/md/index.ts';
import { CECIL_EXECUTIVE, COUNCIL, SHERIFF } from '../__fixtures__/md/counties/offices.ts';
import {
  APPELLATE_JUDGE_AT_LARGE,
  CIRCUIT_JUDGE,
  ORPHANS_COURT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../__fixtures__/md/courts/offices.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/md/municipal/offices.ts';
import { CENTRAL_COMMITTEE_MEMBER } from '../__fixtures__/md/party/offices.ts';
import { MONTGOMERY_BOARD } from '../__fixtures__/md/schools/offices.ts';
import { GOVERNOR, US_REPRESENTATIVE } from '../__fixtures__/md/statewide/offices.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { mdRules } from './md.ts';
import { mdCountiesPart } from './md/counties.ts';
import { mdCourtsPart } from './md/courts.ts';
import { mdHolidays } from './md/holidays.ts';
import { mdMunicipalPart } from './md/municipal.ts';
import { mdPartyPart } from './md/party.ts';
import { mdSchoolsPart } from './md/schools.ts';
import { mdSpecialDistrictsPart } from './md/special-districts.ts';
import { mdStatewidePart } from './md/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  mdStatewidePart,
  mdCountiesPart,
  mdMunicipalPart,
  mdSchoolsPart,
  mdSpecialDistrictsPart,
  mdCourtsPart,
  mdPartyPart,
] as const;

function never(
  trackSet: string,
  track: TrackKind,
  fields: readonly ('opensOn' | 'closesOn' | 'petitionDue')[],
  reason: string,
): RuleDeclaration {
  return {
    id: `md.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields: [...fields], reason },
  };
}

// The families' declarations, each reason as its family test writes it. Election Law § 1-301(b)
// moves an act due on a Saturday, Sunday or legal holiday; every Maryland filing day the fixtures
// exercise is a fixed weekday no holiday of the state's calendar reaches.
const STATEWIDE_CERTIFICATE =
  'The certificate of candidacy closes at 9 p.m. on the last Tuesday in February (22 to 29 February) in a gubernatorial year, and on the 95th day before the primary in any other year (Election Law § 5-303(a)): a Friday from 17 to 23 January before a primary on the fourth Tuesday in April. The one-time deadlines of 2022 (Friday 15 April, the court order) and 2024 (Friday 9 February, 95 days before the primary Chapter 152 of 2023 set) are published. Of the calendar’s holidays only Washington’s birthday (a Monday) falls in late February, and New Year’s Day (1 January, or Monday 2 January) and Dr. Martin Luther King, Jr.’s birthday (a Monday, 15 to 21 January) in January, so none can meet the deadline.';
const STATEWIDE_PETITION =
  'The certificate of candidacy and the petition of a candidate of no party are due at 5 p.m. on the first Monday in August (Election Law § 5-703(d)(1) and (f)(1)), 1 to 7 August; no holiday of the calendar falls in August.';
const STATEWIDE_WRITE_IN =
  'The write-in certificate is due at 5 p.m. on the 7th day before early voting starts (Election Law § 5-303(c)(2)), and early voting starts on the second Thursday before the general (§ 10-301.1(c)(1)): a Thursday from 14 to 20 October. 2020’s Monday 19 October is the published one-time date. Columbus Day is the second Monday in October (8 to 14 October) and no other holiday of the calendar falls in October.';
const COUNTY_CERTIFICATE =
  'The certificate of candidacy is due on the last Tuesday in February of a gubernatorial year (February 22 to 29) or on the 95th day before a presidential primary held on the fourth Tuesday in April, a Friday from January 17 to 24; the 2022 order set Friday, April 15 and the 2024 primary of May 14 put it on Friday, February 9. No legal holiday falls on those days, so Election Law § 1-301(b) never moves the date.';
const COUNTY_PETITION =
  'The petition and its certificate are due on the first Monday in August (August 1 to 7); no legal holiday falls on a Monday in that range, so Election Law § 1-301(b) never moves them.';
const COUNTY_WRITE_IN =
  'The write-in certificate is due on the seventh day before early voting begins on the second Thursday before the general: a Thursday from October 14 to 20, on which no legal holiday falls.';
const BALTIMORE_CERTIFICATE =
  'The certificate is due on the 95th day before a Tuesday primary, always a Friday (from 17 to 23 January for the fourth Tuesday in April; 9 February 2024 for the second Tuesday in May), and before 1 June 2019 on the Wednesday 83 days before it; no Maryland or federal holiday falls on a weekday in those weeks.';
const BALTIMORE_PETITION =
  'The certificate and the petition are due on the first Monday in August (1 to 7 August); no Maryland or federal holiday falls in August.';
const BALTIMORE_WRITE_IN =
  'The write-in certificate is due on the 7th day before early voting begins on the second Thursday before the general election, a Thursday from 14 to 20 October (Monday 19 October in 2020); no Maryland or federal holiday falls on those days.';
const SCHOOL_CERTIFICATE =
  'Md. Code, Elec. Law 5-303(a)(1) closes the certificate of candidacy on the last Tuesday in February of a gubernatorial year (22 to 29 February), and 5-303(a)(2) on the 95th day before a presidential primary held on the fourth Tuesday in April under 8-201(a)(2)(ii) (22 to 28 April), always a Friday from 17 to 23 January. No holiday of the federal list or of State Personnel and Pensions Article 9-201 falls on a Tuesday from 22 to 29 February or on a Friday from 17 to 23 January (Washington’s Birthday and Martin Luther King’s Birthday are Mondays, New Year’s Day is 1 January). The one-time dates of 2022 (Friday 15 April, the Court of Appeals) and 2024 (Friday 9 February, 95 days before the 14 May primary of Chapter 152 of 2023) were business days.';
const SCHOOL_WRITE_IN =
  'Md. Code, Elec. Law 5-303(c)(2) closes the write-in certificate on the 7th day before early voting begins, and early voting begins the second Thursday before the election (10-301.1(c)(1)), so 19 days before a general election on the Tuesday after the first Monday in November: always a Thursday from 14 to 20 October, on which no holiday of the federal list or of State Personnel and Pensions Article 9-201 falls (Columbus Day is a Monday).';
const COURT_CIRCUIT_CERTIFICATE =
  'A circuit judge files by the last Tuesday in February of a gubernatorial year (22 February to 1 March) or the 95th day before the fourth Tuesday in April (a Friday from 17 to 23 January); the 2022 and 2024 days were set by the Court of Appeals and by Chapter 152 of 2023 (a Friday and a Friday). No federal or Maryland holiday falls on a Tuesday in late February or a Friday in mid-January: Presidents Day and the Martin Luther King Jr. day are Mondays.';
// The courts family declares its party-primary rule with sparse published years on the federal
// list; with the state's holidays the 2018 calendar's case runs here too, so the rule has three
// published years (2018, 2022, 2026) and its own never-roll proof.
const COURT_ORPHANS_CERTIFICATE =
  'An orphans’ court judge files by the last Tuesday in February of a gubernatorial year (22 February to 1 March), or on the day an order sets (Friday 15 April 2022); Presidents Day, the only holiday of February, is a Monday.';
const COURT_PETITION =
  'The petition and the certificate are due on the first Monday in August (1 to 7 August, Election Law 5-703(d) and (f)); no federal or Maryland holiday falls in the first week of August.';
const COURT_WRITE_IN =
  'The write-in certificate is due on the 7th day before early voting begins on the second Thursday before the general election (2 to 8 November), so on a Thursday from 14 to 20 October; Columbus Day is a Monday and no other holiday falls in mid-October.';
const PARTY_CERTIFICATE =
  'The certificate is due on the last Tuesday in February, from 22 to 29 February; no legal holiday falls on a Tuesday in those days (Presidents Day is the third Monday), and the 2022 order date, Friday 15 April 2022, is a business day.';

/** The union of the families' declarations. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  never('md_partisan', 'party_primary', ['closesOn'], STATEWIDE_CERTIFICATE),
  never('md_partisan', 'independent', ['closesOn', 'petitionDue'], STATEWIDE_PETITION),
  never('md_partisan', 'write_in', ['closesOn'], STATEWIDE_WRITE_IN),
  // Counties.
  never('md_county_partisan', 'party_primary', ['closesOn'], COUNTY_CERTIFICATE),
  never('md_county_partisan', 'independent', ['closesOn', 'petitionDue'], COUNTY_PETITION),
  never('md_county_partisan', 'write_in', ['closesOn'], COUNTY_WRITE_IN),
  // Municipal.
  never('md_muni_baltimore_filing', 'party_primary', ['closesOn'], BALTIMORE_CERTIFICATE),
  never('md_muni_baltimore_filing', 'independent', ['closesOn', 'petitionDue'], BALTIMORE_PETITION),
  never('md_muni_baltimore_filing', 'write_in', ['closesOn'], BALTIMORE_WRITE_IN),
  // Schools.
  never('md_school_nonpartisan', 'nonpartisan', ['closesOn'], SCHOOL_CERTIFICATE),
  never('md_school_nonpartisan', 'write_in', ['closesOn'], SCHOOL_WRITE_IN),
  // Special districts: the part gives no filing track.
  // Courts.
  never('md_court_candidate', 'nonpartisan', ['closesOn'], COURT_CIRCUIT_CERTIFICATE),
  never('md_court_candidate', 'party_primary', ['closesOn'], COURT_ORPHANS_CERTIFICATE),
  never('md_court_candidate', 'independent', ['closesOn', 'petitionDue'], COURT_PETITION),
  never('md_court_candidate', 'write_in', ['closesOn'], COURT_WRITE_IN),
  // Party.
  never('md_party_central_committee', 'party_primary', ['closesOn'], PARTY_CERTIFICATE),
];

const SUITE: StateSuiteInput = {
  state: 'MD',
  rules: mdRules,
  fixtures: MD_FIXTURES,
  declaredRules,
  // The State Board of Elections, the General Assembly's statute text, the State Archives'
  // constitution text, Baltimore City's code host and the two Montgomery County special taxing
  // districts' own hosts.
  officialHosts: [
    'elections.maryland.gov',
    'mgaleg.maryland.gov',
    'msa.maryland.gov',
    'codes.baltimorecity.gov',
    'friendshipheightsmd.gov',
    'drummondmd.gov',
  ],
  // Nominated at a principal party's primary (Election Law § 8-202(a)(1)(i)): the executive, the
  // legislature, the federal offices, the county offices, Baltimore City's offices and the judges of
  // the orphans' courts (§ 9-210(a)(7)). Boards of education and circuit and appellate judges are
  // nonpartisan; central committee members are chosen at the primary alone.
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'state-treasurer',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
    'county-commission',
    'county-executive',
    'county-treasurer',
    'sheriff',
    'district-attorney',
    'county-row-other',
    'mayor',
    'city-officer',
    'city-council',
    'trial-judge',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const sheriff = fixtureOffice('MD', SHERIFF, 'sheriff');
const council = fixtureOffice('MD', COUNCIL, 'council');
const cecil = fixtureOffice('MD', CECIL_EXECUTIVE, 'cecil executive');
const usHouse = fixtureOffice('MD', US_REPRESENTATIVE, 'us house');
const governor = fixtureOffice('MD', GOVERNOR, 'governor');
const board = fixtureOffice('MD', MONTGOMERY_BOARD, 'school board');
const member = fixtureOffice('MD', CENTRAL_COMMITTEE_MEMBER, 'central committee member');
const circuit = fixtureOffice('MD', CIRCUIT_JUDGE, 'circuit judge');
const orphans = fixtureOffice('MD', ORPHANS_COURT_JUDGE, 'orphans court judge');
const charterMayor: OfficeRef = {
  state: 'MD',
  derivedCycle: null,
  ...MUNICIPAL_OFFICES.mayor,
  templateKey: 'frederick-mayor',
  countyGeoid: '24021',
  schedule: 'md_muni_charter_date',
  trackSet: 'md_muni_charter_filing',
  population: 89537,
};

const primary = (date: string, party: string | null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = mdRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function contestDates(office: OfficeRef, year: number): string[] {
  return mdRules.contests({ office, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of MD_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('MD', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: mdRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('MD', contest.office, contest.id);
      for (const found of mdRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: mdRules
            .filingTracks({
              office,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('Maryland composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(mdRules.state).toBe('MD');
    expect(mdRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(mdRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(mdRules.holidays(2026)).toEqual(mdHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // 10 statewide, 4 counties, 3 municipal, 3 schools, 3 special districts, 6 courts (the 2030
      // statute case among them) and the 2 courts calendars whose filing cases the family left to
      // this test, 4 party.
      expect(MD_FIXTURES).toHaveLength(35);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // The counties and special-district families leave nothing; the courts family leaves its
      // 2018 and 2020 filing cases and the party family its 2018 case: the federal list starts in
      // 2021, and the state's list serves 2016 on.
      expect(MD_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(MD_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      expect(MD_COURTS_STATE_TEST_CASES.map((c) => c.id)).toEqual([
        'md-2018-circuit-certificate',
        'md-2018-orphans-court-certificate',
        'md-2018-circuit-general',
        'md-2018-orphans-court-general',
        'md-2020-circuit-certificate',
        'md-2020-circuit-general',
      ]);
      expect(MD_PARTY_STATE_TEST_CASES).toEqual(['md-2018-primary-centralCommitteeMember']);
      const left = MD_FIXTURES.filter((f) =>
        f.cases.some(
          (c) =>
            MD_COURTS_STATE_TEST_CASES.some((s) => s.id === c.id) ||
            MD_PARTY_STATE_TEST_CASES.includes(c.id),
        ),
      );
      expect(left).toHaveLength(3);
      expect(left).not.toContain(MD_COURTS_FIXTURES[0]);
      expect(checkMatchesCalendar({ ...SUITE, fixtures: left })).toEqual([]);
      // The three years of each rule, with these cases, and their never-roll walks from 2018.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      expect(MD_PARTY_FIXTURES.flatMap((f) => f.cases.map((c) => c.id))).toContain(
        'md-2018-primary-centralCommitteeMember',
      );
      // The 2018 calendar: the certificate of candidacy at 9 p.m. on Tuesday, February 27, 2018,
      // withdrawal Thursday, March 1; the petition at 5 p.m. on Monday, August 6; the write-in
      // certificate at 5 p.m. on Thursday, October 18. None moved.
      const certificate = only(orphans, primary('2018-06-26', 'democratic'), 'party_primary');
      expect([
        certificate.closesOn.value,
        certificate.closesTime?.value,
        certificate.withdrawalDeadline?.value,
      ]).toEqual(['2018-02-27', '21:00', '2018-03-01']);
      expect(only(circuit, primary('2018-06-26', null), 'nonpartisan').closesOn.value).toBe(
        '2018-02-27',
      );
      const petition = only(circuit, general('2018-11-06'), 'independent');
      expect([petition.closesOn.value, petition.petitionDue?.value]).toEqual([
        '2018-08-06',
        '2018-08-06',
      ]);
      expect(only(circuit, general('2018-11-06'), 'write_in').closesOn.value).toBe('2018-10-18');
      expect(
        only(member, primary('2018-06-26', 'republican'), 'party_primary').closesOn.value,
      ).toBe('2018-02-27');
      // The state's list answers for 2017, which the never-roll walks of the 2018 cases read.
      expect(mdRules.holidays(2017).holidays[0]?.date).toBe('2017-01-02');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(80);
    });
  });

  it('the 2026 primary certificate deadline', async () => {
    await eachZone(() => {
      // The 2026 calendar: Tuesday, February 24, 2026, 9 p.m. (Election Law § 5-303(a)(1));
      // withdrawal ten days later, Friday, March 6.
      const track = only(sheriff, primary('2026-06-23', 'democratic'), 'party_primary');
      expect([
        track.closesOn.value,
        track.closesTime?.value,
        track.withdrawalDeadline?.value,
      ]).toEqual(['2026-02-24', '21:00', '2026-03-06']);
      expect(track.closesOn.citation.citation).toBe('Md. Code, Election Law § 5-303(a)(1)');
      expect(track.closesTime?.citation.quote).toContain('9 p.m.');
    });
  });

  it('presidential and gubernatorial primaries differ', async () => {
    await eachZone(() => {
      // 2024: the second Tuesday in May (Chapter 152 of 2023); 2026: the fourth Tuesday in June.
      expect(contestDates(usHouse, 2024)).toEqual([
        '2024-05-14 primary democratic',
        '2024-05-14 primary republican',
        '2024-11-05 general null',
      ]);
      expect(contestDates(sheriff, 2026)).toEqual([
        '2026-06-23 primary democratic',
        '2026-06-23 primary republican',
        '2026-11-03 general null',
      ]);
      expect(contestDates(governor, 2026)[0]).toBe('2026-06-23 primary democratic');
      // Cecil County's executive is on the presidential cycle: none in 2026.
      expect(contestDates(cecil, 2026)).toEqual([]);
    });
  });

  it('one-time dates come from their versions', async () => {
    await eachZone(() => {
      // 2022: the Court of Appeals' order moved the primary to 19 July and the certificate to
      // Friday 15 April; 2026: the general rule, the 2026 calendar's 23 June.
      const in2022 = mdRules.contests({ office: council, year: 2022 });
      expect(in2022.map((c) => c.date)).toEqual(['2022-07-19', '2022-07-19', '2022-11-08']);
      expect(in2022[0]?.dateCitation.citation).toContain('Court of Appeals');
      const in2026 = mdRules.contests({ office: council, year: 2026 });
      expect(in2026[0]?.date).toBe('2026-06-23');
      expect(in2026[0]?.dateCitation.citation).toBe('Md. Code, Election Law § 8-201(a)(2)(i)');
      const filing2022 = only(council, primary('2022-07-19', 'republican'), 'party_primary');
      expect([filing2022.closesOn.value, filing2022.withdrawalDeadline?.value]).toEqual([
        '2022-04-15',
        '2022-04-18',
      ]);
      // 2020: the Governor's proclamation moved the primary to 2 June.
      expect(mdRules.contests({ office: circuit, year: 2020 })[0]?.date).toBe('2020-06-02');
    });
  });

  it('independents file by petition', async () => {
    await eachZone(() => {
      // The 2026 calendar: the petition and its certificate at 5 p.m. on the first Monday in
      // August, August 3 (Election Law § 5-703(d)(1), (f)(1)).
      const track = only(sheriff, general('2026-11-03'), 'independent');
      expect([track.closesOn.value, track.petitionDue?.value, track.closesTime?.value]).toEqual([
        '2026-08-03',
        '2026-08-03',
        '17:00',
      ]);
      expect(track.petitionDue?.citation.citation).toBe('Md. Code, Election Law § 5-703(f)(1)');
    });
  });

  it('school boards are nonpartisan', async () => {
    await eachZone(() => {
      const contests = mdRules.contests({ office: board, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-06-23', 'primary', null],
        ['2026-11-03', 'general', null],
      ]);
      const kinds = contests.flatMap((c) =>
        mdRules
          .filingTracks({ office: board, contest: { date: c.date, kind: c.kind, party: c.party } })
          .map((t) => t.track),
      );
      expect(kinds).toEqual(['nonpartisan', 'write_in']);
    });
  });

  it('central committee seats have a party primary', async () => {
    await eachZone(() => {
      const [contest, ...rest] = mdRules.contests({ office: member, year: 2026 });
      expect(rest).toEqual([]);
      expect([contest?.date, contest?.kind, contest?.party]).toEqual([
        '2026-06-23',
        'primary',
        null,
      ]);
      expect(
        mdRules
          .filingTracks({ office: member, contest: primary('2026-06-23', 'republican') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('sheriff pay by county', async () => {
    await eachZone(() => {
      // Courts and Judicial Proceedings § 2-324(b) (Frederick) and § 2-317(b) (Baltimore County),
      // copied by hand; Montgomery County's section states no amount.
      const pay = (countyGeoid: string) =>
        mdRules.countyPay({ office: { ...sheriff, countyGeoid }, year: 2026 });
      expect(pay('24021')?.value).toEqual({ amountCents: 12_500_000, period: 'year' });
      expect(pay('24021')?.citation.citation).toBe(
        'Md. Code, Courts and Judicial Proceedings § 2-324(b)',
      );
      expect(pay('24005')?.value.amountCents).toBe(13_800_000);
      expect(pay('24031')).toBeNull();
      expect(mdRules.countyPay({ office: { ...council, countyGeoid: '24021' }, year: 2026 })).toBe(
        null,
      );
    });
  });

  it('municipal elections are left to charters', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2030; year += 1) {
        expect(mdRules.contests({ office: charterMayor, year })).toEqual([]);
      }
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = mdRules.holidays(2026).holidays;
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-04',
        '2026-09-07',
        '2026-10-12',
        '2026-11-03',
        '2026-11-11',
        '2026-11-26',
        '2026-11-27',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('run plans pass the state-template rules', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('MD', part, mdHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2018-01-15', '2022-03-01', '2024-01-15', '2026-01-15', '2026-06-01']) {
            for (const kind of tracks) {
              const template = mdRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'MD');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = mdRules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (plan === null) {
      throw new Error('no party run plan for county-commission');
    }
    assertRunPlanTemplate(plan, 'MD');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Md. Code, Election Law § 8-202(a)(1)(i)',
    );
  });

  it('run plan for an independent filer', () => {
    const plan = mdRules.runPlan('county-commission', 'independent', '2026-01-15');
    if (plan === null) {
      throw new Error('no independent run plan for county-commission');
    }
    assertRunPlanTemplate(plan, 'MD');
    const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.anchor).toBe('petition_due');
    expect(signatures?.note?.ruleCitation).toBe('Md. Code, Election Law § 5-703(f)(1)');
  });

  it('run plan for a nonpartisan school board filer', () => {
    const plan = mdRules.runPlan('school-board', 'nonpartisan', '2026-01-15');
    if (plan === null) {
      throw new Error('no nonpartisan run plan for school-board');
    }
    assertRunPlanTemplate(plan, 'MD');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(mdRules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: data/wave-dates.yaml has no Maryland row, and no fixture holds a 2028 date. The courts
    // family's 2030 case is a hand-worked statute case (statute_case: true), not a calendar date.
    for (const fixture of MD_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

// The courts part's statute pass cases through the composed module: the appellate courts'
// continuance questions are retention contests with no party and no filing track (art. IV, § 5A(c)
// to (e); Election Law § 5-301(f)(2)), put only at the even years' general elections (art. XVII,
// § 2); the orphans' courts are elected with the Governor (art. XVII, § 3).
describe('Maryland composed rules, statute pass', () => {
  const justice = fixtureOffice('MD', SUPREME_COURT_JUSTICE, 'supreme court justice');
  const appellate = fixtureOffice('MD', APPELLATE_JUDGE_AT_LARGE, 'appellate judge at large');

  function contestsOf(office: OfficeRef, year: number) {
    return mdRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party]);
  }

  it('retention contests are retention', async () => {
    await eachZone(() => {
      for (const office of [justice, appellate]) {
        expect(
          mdRules
            .contests({ office, year: 2026 })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
        ).toEqual([['2026-11-03', 'retention', null, false]]);
        expect(
          mdRules.filingTracks({
            office,
            contest: { date: '2026-11-03', kind: 'retention', party: null },
          }),
        ).toEqual([]);
      }
    });
  });

  it('no retention without an anchored year', () => {
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(justice, year), String(year)).toEqual([]);
      expect(contestsOf(appellate, year), String(year)).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    expect(contestsOf(orphans, 2026)).toEqual([
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contestsOf(orphans, 2028)).toEqual([]);
    expect(contestsOf(orphans, 2030).map(([date]) => date)).toEqual([
      '2030-06-25',
      '2030-06-25',
      '2030-11-05',
    ]);
    expect(contestsOf(circuit, 2027)).toEqual([]);
    // Montgomery's two 2028 term-end judges are held; its verified seats stand in 2032.
    expect(contestsOf(circuit, 2028)).toEqual([]);
    expect(contestsOf(circuit, 2032).map(([, kind]) => kind)).toEqual(['primary', 'general']);
    // Baltimore City has two judges whose 15-year terms end in 2027, standing in 2028.
    const baltimoreCity = fixtureOffice(
      'MD',
      { ...CIRCUIT_JUDGE, templateKey: 'circuit-judge-baltimore-city' },
      'baltimore circuit judge',
    );
    expect(contestsOf(baltimoreCity, 2028).map(([, kind]) => kind)).toEqual(['primary', 'general']);
  });
});
