// Colorado's counties family part (D-950, D-951): the even-year contests, filing tracks,
// certification, run plans and statutory pay of the county offices C.R.S. 1-4-205 and 1-4-206 make
// elective and of the district attorneys, all on the partisan ballot of the June primary and the
// November general election. The schedule gives every even year; which of them an office is elected
// in follows from its template's stagger group (PIPE-expand step 8). A major-party candidate reaches
// the primary ballot by assembly designation or by petition (C.R.S. 1-4-102): the one party track
// carries the petition route (PIPE-rules-api, "Nomination by caucus, assembly or convention").
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { withPartisanOffice } from './filing-office.ts';

export const CO_COUNTY_PARTISAN = 'co_county_partisan';
/**
 * The city and county of Denver's charter county office (its Clerk and Recorder): the municipal
 * general election in April of odd years with its June run-off, and the charter's nomination
 * petition and write-in affidavit.
 */
export const CO_COUNTY_DENVER = 'co_county_denver';

const STATE = 'CO';

// The Colorado Revised Statutes as the Office of Legislative Legal Services publishes them on the
// General Assembly's own host, by title and edition.
const OLLS = 'https://content.leg.colorado.gov/sites/default/files/images/olls';
const TITLE_1 = `${OLLS}/crs2024-title-01.pdf`;
const TITLE_1_2023 = `${OLLS}/crs2023-title-01.pdf`;
/** Legislative Council Staff's memorandum of the indexed county officer salaries (30-2-102(2.3)(b)). */
/** The Charter of the City and County of Denver, as the city publishes it. */
const DENVER_CHARTER =
  'https://www.denvergov.org/files/assets/public/v/1/city-council/documents/denvercitycharter.pdf';
/** The Denver Elections Division's 2027 municipal candidate information packet (revised 2025-11-21). */
const DENVER_PACKET =
  'https://www.denvergov.org/files/assets/public/v/1/clerk-and-recorder/documents/operations-division/compliance/2025/2027_denver_municipal_candidate_information_packet_11.21.pdf';
/**
 * The first year Denver's rules are given: the cycle the packet describes. The city's posted
 * charter copy predates the move of the election to April, and the amendment's own date was not
 * read, so no earlier cycle is answered.
 */
const DENVER_FIRST_YEAR = 2027;
/** The packet's revision date, the day from which its statement of the charter is cited. */
const DENVER_PACKET_FROM: IsoDate = '2025-11-21';
const CURRENT_SALARY_MEMO =
  'https://content.leg.colorado.gov/sites/default/files/r26-872-salaries-for-elected-county-offices-for-terms-beginning-in-2026-and-2027-accessible%20(1).pdf';
const SALARY_MEMO =
  'https://content.leg.colorado.gov/sites/default/files/2025-11/R25-975_Salaries-for-Elected-County-Offices-for-terms-beginning-in-2026-and-2027-accessible.pdf';

/** The first contest year the part gives: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function law(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days.
const PRIMARY_DAY = law(
  'C.R.S. 1-4-101(1)',
  TITLE_1,
  'Except as provided in section 1-4-104.5, a primary election shall be held on the last Tuesday in June of even-numbered years to nominate candidates of political parties to be voted for at the succeeding general election.',
  '2009-08-05',
);
const GENERAL_DAY = law(
  'C.R.S. 1-4-201',
  TITLE_1,
  'A general election shall be held in all precincts in this state on the Tuesday succeeding the first Monday of November in every even-numbered year.',
  '1993-01-01',
);

/**
 * The parties whose primary the county offices are on: the major political parties, the only ones
 * entitled to nominate at a primary (1-4-101(1)); a minor party's primary is held only when more
 * than one of its candidates qualifies (1-4-1304(1.5)), which no rule can know in advance.
 */
const MAJOR_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`co counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== CO_COUNTY_PARTISAN && id !== CO_COUNTY_DENVER) {
    throw new RangeError(`co counties: unknown ${kind} ${id}`);
  }
}

/** The last Tuesday in June (1-4-101(1)). */
export function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, -1);
}

/** The Tuesday succeeding the first Monday of November (1-4-201). */
export function generalDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

// Denver's municipal general election and its run-off (Denver Charter §§ 8.2.2, 8.2.21).
const DENVER_GENERAL_DAY = law(
  'Denver Charter § 8.2.2, as stated by the Denver Elections Division',
  DENVER_PACKET,
  'In the City and County of Denver, a Municipal General Election must be held on the first Tuesday in April of every odd-numbered year.',
  DENVER_PACKET_FROM,
);
const DENVER_RUNOFF_DAY = law(
  'Denver Charter § 8.2.21',
  DENVER_CHARTER,
  'If, at a general City and County election, no candidate receives a majority of the votes cast for Mayor, for Auditor, for Clerk and Recorder, or for district Councilmember in the respective districts, a run-off election shall be held on the first Tuesday in June following the general election.',
  '2013-11-05',
);

/** The first Tuesday in April (Denver Charter § 8.2.2). */
export function denverGeneralDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

/** The first Tuesday in June after it (Denver Charter § 8.2.21). */
export function denverRunoffDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 1);
}

function denverContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 1 || year < DENVER_FIRST_YEAR) {
    return [];
  }
  return [
    {
      date: denverGeneralDate(year),
      kind: 'general',
      party: null,
      dateCitation: DENVER_GENERAL_DAY,
      electsOutright: false,
    },
    {
      date: denverRunoffDate(year),
      kind: 'general_runoff',
      party: null,
      dateCitation: DENVER_RUNOFF_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, 'schedule');
  if (office.schedule === CO_COUNTY_DENVER) {
    return denverContests(year);
  }
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryDate(year);
  return [
    ...MAJOR_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: generalDate(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function iso(year: number, month: number, day: number): IsoDate {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function calendarOf(holidays: StateHolidays, date: IsoDate): HolidayCalendar {
  return holidays(Number(date.slice(0, 4)));
}

// The computation of time (1-1-106): a last day after an event that falls on a weekend or legal
// holiday moves to the next business day when the act is a filing (subsection (4)); a period
// counted before an election ends on the prior business day (subsection (5)).
const NEXT_BUSINESS_DAY = law(
  'C.R.S. 1-1-106(4)',
  TITLE_1,
  'If the last day for any act to be done or the last day of any period is a Saturday, Sunday, or legal holiday and completion of such act involves a filing or other action during business hours, the period is extended to include the next day which is not a Saturday, Sunday, or legal holiday.',
  '1999-05-20',
);
const PRIOR_BUSINESS_DAY = law(
  'C.R.S. 1-1-106(5)',
  TITLE_1,
  'If the state constitution or a state statute requires doing an act in "not less than" or "no later than" or "at least" a certain number of days or "prior to" a certain number of days or a certain number of months "before" the date of an election, or any phrase that suggests a similar meaning, the period is shortened to and ends on the prior business day that is not a Saturday, Sunday, or legal holiday, except as provided in section 1-2-201 (3).',
  '1999-05-20',
);

/** `days` before `election`, moved to the prior business day (1-1-106(5)). */
function beforeElection(
  election: IsoDate,
  days: number,
  holidays: StateHolidays,
  section: Citation,
): Computed<IsoDate> {
  const day = addDays(election, -days);
  const due = roll(day, 'previous_business_day', calendarOf(holidays, day));
  return computed(due, due === day ? section : PRIOR_BUSINESS_DAY);
}

// The major-party candidate petition (1-4-801(5)(a)), in two versions: until August 6, 2024 from
// the third Tuesday in January to the third Tuesday in March; from H.B. 24-1067 (August 7, 2024)
// from the first business day in January to the third Tuesday in March or the 75th day after the
// first business day in January, whichever is later.
const PETITION_2021 = law(
  'C.R.S. 1-4-801(5)(a)',
  TITLE_1_2023,
  'Party petitions shall not be circulated nor any signatures be obtained prior to the third Tuesday in January. Petitions must be filed no later than the close of business on the third Tuesday in March.',
  '2021-06-21',
  '2024-08-06',
);
const PETITION_OPENS = law(
  'C.R.S. 1-4-801(5)(a)',
  TITLE_1,
  'Party petitions shall not be circulated nor any signatures be obtained prior to the first business day in January.',
  '2024-08-07',
);
const PETITION_DUE = law(
  'C.R.S. 1-4-801(5)(a)',
  TITLE_1,
  'Petitions must be filed no later than the close of business on the third Tuesday in March, or on the seventy-fifth day after the first business day in January, whichever is later.',
  '2024-08-07',
);

type Petition = { readonly opens: Computed<IsoDate>; readonly due: Computed<IsoDate> };
type PetitionRule = (year: number, holidays: StateHolidays) => Petition;

/** The first business day in January. */
function firstBusinessDay(year: number, holidays: StateHolidays): IsoDate {
  return roll(iso(year, 1, 1), 'next_business_day', holidays(year));
}

export const PARTY_PETITION: readonly Versioned<PetitionRule>[] = [
  {
    validFrom: '2021-06-21',
    validTo: '2024-08-06',
    rule: (year) => ({
      opens: computed(nthWeekdayOfMonth(year, 1, TUESDAY, 3), PETITION_2021),
      due: computed(nthWeekdayOfMonth(year, 3, TUESDAY, 3), PETITION_2021),
    }),
  },
  {
    validFrom: '2024-08-07',
    validTo: null,
    rule: (year, holidays) => {
      const opens = firstBusinessDay(year, holidays);
      const thirdTuesday = nthWeekdayOfMonth(year, 3, TUESDAY, 3);
      const day75 = addDays(opens, 75);
      const later = day75 > thirdTuesday ? day75 : thirdTuesday;
      const due = roll(later, 'next_business_day', holidays(year));
      return {
        opens: computed(opens, PETITION_OPENS),
        due: computed(due, due === later ? PETITION_DUE : NEXT_BUSINESS_DAY),
      };
    },
  },
];

// The unaffiliated candidate's petition (1-4-802): circulated from the 173rd day before the
// general election and filed by the 117th, at 3 p.m. until S.B. 24-210 (June 6, 2024) and at
// 5 p.m. since.
const UNAFFILIATED_OPENS = law(
  'C.R.S. 1-4-802(1)(d)(I)',
  TITLE_1,
  'No petition to nominate an unaffiliated candidate, except petitions for candidates for vacancies to unexpired terms of representatives in congress, shall be circulated or any signatures obtained thereon earlier than one hundred seventy-three days before the general election.',
  '2012-05-17',
);
const UNAFFILIATED_DUE_2012 = law(
  'C.R.S. 1-4-802(1)(f)(I)',
  TITLE_1_2023,
  'petitions shall be filed no later than 3 p.m. on the one hundred seventeenth day before the general election',
  '2012-05-17',
  '2024-06-05',
);
const UNAFFILIATED_DUE = law(
  'C.R.S. 1-4-802(1)(f)(I)',
  TITLE_1,
  'Except as provided in subsection (1)(f)(II) of this section, petitions must be filed no later than 5 p.m. on the one hundred seventeenth day before the general election',
  '2024-06-06',
);

type Unaffiliated = { readonly due: Citation; readonly time: string };

const UNAFFILIATED_VERSIONS: readonly Versioned<Unaffiliated>[] = [
  {
    validFrom: '2012-05-17',
    validTo: '2024-06-05',
    rule: { due: UNAFFILIATED_DUE_2012, time: '15:00' },
  },
  { validFrom: '2024-06-06', validTo: null, rule: { due: UNAFFILIATED_DUE, time: '17:00' } },
];

// The write-in candidate's affidavit of intent (1-4-1102(1)).
const WRITE_IN = law(
  'C.R.S. 1-4-1102(1)',
  TITLE_1,
  'Except as provided in subsection (2) of this section, the affidavit of intent shall be filed by the close of business on the sixty-seventh day before a primary election and by the close of business on the one hundred tenth day before any other election.',
  '2011-05-27',
);

type TrackFields = Omit<TrackOut, 'alternatives' | 'whereToFile' | 'withdrawalDeadline'>;

function track(fields: TrackFields): TrackOut {
  return { ...fields, alternatives: [], whereToFile: null, withdrawalDeadline: null };
}

function partyTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const petition = selectVersion(PARTY_PETITION, contest.date)(year, holidays);
  return track({
    track: 'party_primary',
    opensOn: petition.opens,
    closesOn: petition.due,
    // "The close of business" states no hour.
    closesTime: null,
    petitionOpens: petition.opens,
    petitionDue: petition.due,
    // Petition/assembly filing; Colorado's code sets no filing fee for a county office.
    fee: computed({ kind: 'none' }, petition.due.citation),
    // C.R.S. 1-4-801(2)(a): the lesser of 1,000 or 10% of the party's last primary vote (stated cap).
    signatures: computed({ kind: 'fixed', count: 1000 } as const, petition.due.citation),
  });
}

function unaffiliatedTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const version = selectVersion(UNAFFILIATED_VERSIONS, contest.date);
  const opens = beforeElection(contest.date, 173, holidays, UNAFFILIATED_OPENS);
  const due = beforeElection(contest.date, 117, holidays, version.due);
  return track({
    track: 'independent',
    opensOn: opens,
    closesOn: due,
    closesTime: computed(version.time, version.due),
    petitionOpens: opens,
    petitionDue: due,
    fee: computed({ kind: 'none' }, version.due),
    // C.R.S. 1-4-802(1)(c)(VII): the lesser of 1,000 or 2% of last general vote (stated cap).
    signatures: computed({ kind: 'fixed', count: 1000 } as const, version.due),
  });
}

function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const days = contest.kind === 'primary' ? 67 : 110;
  return track({
    track: 'write_in',
    opensOn: null,
    closesOn: beforeElection(contest.date, days, holidays, WRITE_IN),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' } as const, WRITE_IN),
  });
}

// Denver's nomination petition (Denver Charter § 8.2.7, Clerk and Recorder rules 4.2.1 and
// 4.3.3(A)): 300 signers, circulated from the 111th day before the election and filed by the 75th;
// and the write-in affidavit, filed at least 15 days before (D.R.M.C. § 15-10). The run-off's
// candidates are the general election's two highest (§ 8.2.21), so it has no track. Each day falls
// on one weekday (a Wednesday, a Thursday and a Monday before the first Tuesday in April) that no
// holiday reaches, so none is moved.
const DENVER_PETITION_OPENS = law(
  'Denver Clerk and Recorder Rule 4.3.3(A)',
  DENVER_PACKET,
  'Petitions of nomination must not be circulated prior to one hundred-eleven (111) days before the Municipal General Election',
  DENVER_PACKET_FROM,
);
const DENVER_PETITION_DUE = law(
  'Denver Charter § 8.2.7; Denver Clerk and Recorder Rule 4.2.1',
  DENVER_PACKET,
  'A nomination petition must be filed with the Denver Elections Division no later than seventy-five (75) days before the election date',
  DENVER_PACKET_FROM,
);
const DENVER_SIGNERS = law(
  'Denver Charter § 8.2.7',
  DENVER_PACKET,
  'The petition must be signed by at least three hundred (300) registered voters who reside within the City and County of Denver',
  DENVER_PACKET_FROM,
);
const DENVER_WRITE_IN = law(
  'D.R.M.C. § 15-10',
  DENVER_PACKET,
  'no write-in vote for any office will be counted unless the candidate has filed an affidavit of intent to accept the office with the Denver Elections Division at least fifteen (15) days before the day of the election',
  DENVER_PACKET_FROM,
);

function denverTracks(contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const opens = computed(addDays(contest.date, -111), DENVER_PETITION_OPENS);
  const due = computed(addDays(contest.date, -75), DENVER_PETITION_DUE);
  return [
    track({
      track: 'nonpartisan',
      opensOn: opens,
      closesOn: due,
      closesTime: null,
      petitionOpens: opens,
      petitionDue: due,
      fee: computed({ kind: 'none' }, DENVER_PETITION_DUE),
      signatures: computed({ kind: 'fixed' as const, count: 300 }, DENVER_SIGNERS),
    }),
    track({
      track: 'write_in',
      opensOn: null,
      closesOn: computed(addDays(contest.date, -15), DENVER_WRITE_IN),
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, DENVER_WRITE_IN),
      signatures: computed({ kind: 'none' } as const, DENVER_WRITE_IN),
    }),
  ];
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  assertServed(Number(contest.date.slice(0, 4)));
  if (office.trackSet === CO_COUNTY_DENVER) {
    const tracks = denverTracks(contest);
    if (contest.date < DENVER_PACKET_FROM) {
      return tracks;
    }
    return tracks.map((t) => ({
      ...t,
      whereToFile: computed(
        'Denver Elections Division',
        t.track === 'write_in' ? DENVER_WRITE_IN : DENVER_PETITION_DUE,
      ),
    }));
  }
  if (contest.kind === 'primary') {
    return [partyTrack(contest, holidays), writeInTrack(contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [unaffiliatedTrack(contest, holidays), writeInTrack(contest, holidays)];
  }
  return [];
}

// The county canvass board completes its duties no later than the 22nd day after the election.
const CANVASS = law(
  'C.R.S. 1-10-102(1)',
  TITLE_1,
  'No later than the twenty-second day after any election coordinated by the county clerk and recorder, the canvass board shall complete its duties.',
  '2018-05-29',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  // Denver's charter election: no section read gives its canvass a day.
  if (office.schedule === CO_COUNTY_DENVER) {
    return null;
  }
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, 22), CANVASS);
}

// County officer salaries (30-2-102): the statute assigns each statutory county to a category, and
// Legislative Council Staff indexes the category's salary every two years and posts it
// (30-2-102(2.3)(b)). The amount is the one for terms beginning in the year asked. Home rule
// counties and the cities and counties set their own pay (the memorandum's notes), and a category
// II to IV coroner's pay depends on whether the county made the office full time (30-2-102(2.3)(c)
// to (f)), so neither has an amount here.
type Category =
  | 'I-A'
  | 'I-D'
  | 'II-A'
  | 'II-B'
  | 'III-A'
  | 'III-B'
  | 'III-C'
  | 'IV-A'
  | 'IV-B'
  | 'IV-C'
  | 'V-A'
  | 'V-B'
  | 'V-C'
  | 'V-D'
  | 'VI-C'
  | 'VI-D';

/** Each statutory county's category for terms beginning on or after August 7, 2024 (30-2-102(1.5)(a)). */
export const CO_COUNTY_CATEGORY: Readonly<Record<string, Category>> = {
  '08001': 'I-A', // Adams
  '08005': 'I-A', // Arapahoe
  '08013': 'I-A', // Boulder
  '08035': 'I-A', // Douglas
  '08037': 'I-A', // Eagle
  '08041': 'I-A', // El Paso
  '08059': 'I-A', // Jefferson
  '08069': 'I-A', // Larimer
  '08101': 'I-A', // Pueblo
  '08107': 'I-A', // Routt
  '08117': 'I-A', // Summit
  '08077': 'I-D', // Mesa
  '08045': 'II-A', // Garfield
  '08049': 'II-A', // Grand
  '08067': 'II-A', // La Plata
  '08043': 'II-B', // Fremont
  '08007': 'III-A', // Archuleta
  '08015': 'III-A', // Chaffee
  '08019': 'III-A', // Clear Creek
  '08029': 'III-A', // Delta
  '08039': 'III-A', // Elbert
  '08051': 'III-A', // Gunnison
  '08081': 'III-A', // Moffat
  '08083': 'III-A', // Montezuma
  '08085': 'III-A', // Montrose
  '08087': 'III-A', // Morgan
  '08091': 'III-A', // Ouray
  '08093': 'III-A', // Park
  '08103': 'III-A', // Rio Blanco
  '08113': 'III-A', // San Miguel
  '08119': 'III-A', // Teller
  '08003': 'III-B', // Alamosa
  '08047': 'III-B', // Gilpin
  '08075': 'III-B', // Logan
  '08071': 'III-C', // Las Animas
  '08105': 'III-C', // Rio Grande
  '08089': 'III-C', // Otero
  '08027': 'IV-A', // Custer
  '08099': 'IV-A', // Prowers
  '08063': 'IV-B', // Kit Carson
  '08065': 'IV-B', // Lake
  '08121': 'IV-B', // Washington
  '08055': 'IV-C', // Huerfano
  '08125': 'IV-C', // Yuma
  '08009': 'V-A', // Baca
  '08021': 'V-A', // Conejos
  '08023': 'V-A', // Costilla
  '08053': 'V-A', // Hinsdale
  '08073': 'V-A', // Lincoln
  '08079': 'V-A', // Mineral
  '08095': 'V-A', // Phillips
  '08109': 'V-A', // Saguache
  '08111': 'V-A', // San Juan
  '08025': 'V-B', // Crowley
  '08011': 'V-C', // Bent
  '08033': 'V-C', // Dolores
  '08017': 'V-D', // Cheyenne
  '08057': 'VI-C', // Jackson
  '08115': 'VI-C', // Sedgwick
  '08061': 'VI-D', // Kiowa
};

// SB 26-092 changed these statutory counties on August 12, 2026. Pitkin
// also moved but sets its own salaries. Keep the older assignments above.
const MOVED_IN_2026: Readonly<Partial<Record<string, Category>>> = {
  '08065': 'IV-A', // Lake
  '08017': 'V-C', // Cheyenne
  '08033': 'V-D', // Dolores
};

/** The four counties S.B. 24-138 moved for terms commencing on or after August 7, 2024. */
const MOVED_IN_2024: ReadonlySet<string> = new Set(['08039', '08043', '08053', '08105']);

/** Dollars by office group: commissioners, sheriffs, treasurers assessors and clerks, coroners, surveyors. */
type Row = {
  readonly commissioner: number;
  readonly sheriff: number;
  readonly officer: number;
  readonly coroner: number | null;
  readonly surveyor: number;
  /** The table's row of the first three columns, and of the coroner and surveyor columns. */
  readonly quotes: readonly [string, string];
};

type SalaryTable = {
  readonly firstYear: number;
  readonly lastYear: number;
  readonly table: string;
  readonly rows: Readonly<Record<Category, Row>>;
};

function row(
  commissioner: number,
  sheriff: number,
  officer: number,
  coroner: number | null,
  surveyor: number,
  quotes: readonly [string, string],
): Row {
  return { commissioner, sheriff, officer, coroner, surveyor, quotes };
}

// Table 1 (terms beginning in 2026 and 2027) and Table 7 (2024 and 2025) of the memorandum. The
// coroner is the full-time amount where the category has only full-time coroners (category I), the
// part-time amount where it has only part-time ones (categories V and VI), and null otherwise.
const SALARY_TABLES: readonly SalaryTable[] = [
  {
    firstYear: 2026,
    lastYear: 2028,
    table: 'Table 1',
    rows: {
      'I-A': row(158_669, 201_926, 158_669, 158_669, 9_996, [
        'I-A $158,669 $201,926 $158,669 Adams, Arapahoe, Boulder, Douglas, Eagle, El Paso, Jefferson, Larimer, Pueblo, Routt, Summit, Pitkin and Weld',
        'I-A Not applicable $158,669 $9,996 Adams, Arapahoe, Boulder, Douglas, Eagle, El Paso, Jefferson, Larimer, Pueblo, Routt, Summit, Pitkin and Weld',
      ]),
      'I-D': row(122_053, 155_327, 122_053, 122_053, 7_689, [
        'I-D $122,053 $155,327 $122,053 Mesa',
        'I-D Not applicable $122,053 $7,689 Mesa',
      ]),
      'II-A': row(131_770, 159_396, 131_770, null, 7_997, [
        'II-A $131,770 $159,396 $131,770 Garfield, Grand, and La Plata',
        'II-A $80,334 $131,770 $7,997 Garfield, Grand, and La Plata',
      ]),
      'II-B': row(121_634, 147_135, 121_634, null, 7_382, [
        'II-B $121,634 $147,135 $121,634 Fremont',
        'II-B $74,155 $121,634 $7,382 Fremont',
      ]),
      'III-A': row(106_325, 138_131, 106_325, null, 5_998, [
        'III-A $106,325 $138,131 $106,325 Archuleta, Chaffee, Clear Creek, Delta, Elbert, Gunnison, Moffat, Montezuma, Montrose, Morgan, Ouray, Park, Rio Blanco, San Miguel, and Teller',
        'III-A $60,160 $106,325 $5,998 Archuleta, Chaffee, Clear Creek, Delta, Elbert, Gunnison, Moffat, Montezuma, Montrose, Morgan, Ouray, Park, Rio Blanco, San Miguel, and Teller',
      ]),
      'III-B': row(98_146, 127_506, 98_146, null, 5_536, [
        'III-B $98,146 $127,506 $98,146 Alamosa, Gilpin, and Logan',
        'III-B $55,532 $98,146 $5,536 Alamosa, Gilpin, and Logan',
      ]),
      'III-C': row(89_967, 116_880, 89_967, null, 5_075, [
        'III-C $89,967 $116,880 $89,967 Las Animas, Rio Grande, and Otero',
        'III-C $50,904 $89,967 $5,075 Las Animas, Rio Grande, and Otero',
      ]),
      'IV-A': row(90_330, 121_046, 90_330, null, 3_999, [
        'IV-A $90,330 $121,046 $90,330 Custer, Lake, and Prowers',
        'IV-A $40,167 $90,330 $3,999 Custer, Lake, and Prowers',
      ]),
      'IV-B': row(83_382, 111_735, 83_382, null, 3_691, [
        'IV-B $83,382 $111,735 $83,382 Kit Carson and Washington',
        'IV-B $37,077 $83,382 $3,691 Kit Carson and Washington',
      ]),
      'IV-C': row(76_433, 102_424, 76_433, null, 3_383, [
        'IV-C $76,433 $102,424 $76,433 Huerfano and Yuma',
        'IV-C $33,988 $76,433 $3,383 Huerfano and Yuma',
      ]),
      'V-A': row(79_607, 89_240, 79_607, 17_993, 1_999, [
        'V-A $79,607 $89,240 $79,607 Baca, Conejos, Costilla, Hinsdale, Lincoln, Mineral, Phillips, Saguache, and San Juan',
        'V-A $17,993 Not applicable $1,999 Baca, Conejos, Costilla, Hinsdale, Lincoln, Mineral, Phillips, Saguache, and San Juan',
      ]),
      'V-B': row(73_483, 82_375, 73_483, 16_609, 1_845, [
        'V-B $73,483 $82,375 $73,483 Crowley',
        'V-B $16,609 Not applicable $1,845 Crowley',
      ]),
      'V-C': row(67_360, 75_511, 67_360, 15_225, 1_692, [
        'V-C $67,360 $75,511 $67,360 Bent and Cheyenne',
        'V-C $15,225 Not applicable $1,692 Bent and Cheyenne',
      ]),
      'V-D': row(61_236, 68_646, 61_236, 13_841, 1_538, [
        'V-D $61,236 $68,646 $61,236 Dolores',
        'V-D $13,841 Not applicable $1,538 Dolores',
      ]),
      'VI-C': row(61_054, 71_512, 61_054, 13_841, 1_538, [
        'VI-C $61,054 $71,512 $61,054 Jackson and Sedgwick',
        'VI-C $13,841 Not applicable $1,538 Jackson and Sedgwick',
      ]),
      'VI-D': row(55_504, 65_011, 55_504, 12_583, 1_398, [
        'VI-D $55,504 $65,011 $55,504 Kiowa',
        'VI-D $12,583 Not applicable $1,398 Kiowa',
      ]),
    },
  },
  {
    firstYear: 2024,
    lastYear: 2025,
    table: 'Table 7',
    rows: {
      'I-A': row(150_991, 192_155, 150_991, 150_991, 9_513, [
        'I-A $150,991 $192,155 $150,991',
        'I-A Not applicable $150,991 $9,513',
      ]),
      'I-D': row(116_147, 147_811, 116_147, 116_147, 7_317, [
        'I-D $116,147 $147,811 $116,147 Mesa',
        'I-D Not applicable $116,147 $7,317 Mesa',
      ]),
      'II-A': row(125_394, 151_683, 125_394, null, 7_610, [
        'II-A $125,394 $151,683 $125,394 Garfield, Grand, and La Plata',
        'II-A $76,447 $125,394 $7,610 Garfield, Grand, and La Plata',
      ]),
      'II-B': row(115_748, 140_015, 115_748, null, 7_025, [
        'II-B $115,748 $140,015 $115,748 Fremont** and Pitkin*',
        'II-B $70,566 $115,748 $7,025 Fremont** and Pitkin*',
      ]),
      'III-A': row(101_180, 131_447, 101_180, null, 5_708, [
        'III-A $101,180 $131,447 $101,180',
        'III-A $57,249 $101,180 $5,708',
      ]),
      'III-B': row(93_397, 121_336, 93_397, null, 5_269, [
        'III-B $93,397 $121,336 $93,397 Alamosa, Gilpin, and Logan',
        'III-B $52,845 $93,397 $5,269 Alamosa, Gilpin, and Logan',
      ]),
      'III-C': row(85_614, 111_224, 85_614, null, 4_829, [
        'III-C $85,614 $111,224 $85,614 Las Animas, Rio Grande**, and Otero',
        'III-C $48,441 $85,614 $4,829 Las Animas, Rio Grande**, and Otero',
      ]),
      'IV-A': row(85_959, 115_189, 85_959, null, 3_805, [
        'IV-A $85,959 $115,189 $85,959 Custer and Prowers',
        'IV-A $38,223 $85,959 $3,805 Custer and Prowers',
      ]),
      'IV-B': row(79_347, 106_328, 79_347, null, 3_512, [
        'IV-B $79,347 $106,328 $79,347 Kit Carson, Lake, and Washington',
        'IV-B $35,283 $79,347 $3,512 Kit Carson, Lake, and Washington',
      ]),
      'IV-C': row(72_735, 97_468, 72_735, null, 3_220, [
        'IV-C $72,735 $97,468 $72,735 Huerfano and Yuma',
        'IV-C $32,343 $72,735 $3,220 Huerfano and Yuma',
      ]),
      'V-A': row(75_755, 84_922, 75_755, 17_123, 1_903, [
        'V-A $75,755 $84,922 $75,755',
        'V-A $17,123 Not applicable $1,903',
      ]),
      'V-B': row(69_928, 78_389, 69_928, 15_806, 1_756, [
        'V-B $69,928 $78,389 $69,928 Crowley',
        'V-B $15,806 Not applicable $1,756 Crowley',
      ]),
      'V-C': row(64_100, 71_857, 64_100, 14_488, 1_610, [
        'V-C $64,100 $71,857 $64,100 Bent and Dolores',
        'V-C $14,488 Not applicable $1,610 Bent and Dolores',
      ]),
      'V-D': row(58_273, 65_324, 58_273, 13_171, 1_463, [
        'V-D $58,273 $65,324 $58,273 Cheyenne',
        'V-D $13,171 Not applicable $1,463 Cheyenne',
      ]),
      'VI-C': row(58_100, 68_052, 58_100, 13_171, 1_463, [
        'VI-C $58,100 $68,052 $58,100 Jackson and Sedgwick',
        'VI-C $13,171 Not applicable $1,463 Jackson and Sedgwick',
      ]),
      'VI-D': row(52_818, 61_865, 52_818, 11_974, 1_330, [
        'VI-D $52,818 $61,865 $52,818 Kiowa',
        'VI-D $11,974 Not applicable $1,330 Kiowa',
      ]),
    },
  },
];

type PayColumn = 'commissioner' | 'sheriff' | 'officer' | 'coroner' | 'surveyor';

/** The salary column of an office: by office type, and by template key for the two row offices. */
function payColumn(office: OfficeRef): PayColumn | null {
  switch (office.officeTypeId) {
    case 'county-commission':
      return 'commissioner';
    case 'sheriff':
      return 'sheriff';
    case 'county-clerk':
    case 'county-treasurer':
    case 'county-assessor':
      return 'officer';
    case 'county-row-other':
      return office.templateKey === 'county-coroner'
        ? 'coroner'
        : office.templateKey === 'county-surveyor'
          ? 'surveyor'
          : null;
    default:
      return null;
  }
}

function countyPay(
  office: OfficeRef,
  year: number,
): ReturnType<NonNullable<StateRulesPart['countyPay']>> {
  const geoid = office.countyGeoid;
  const column = payColumn(office);
  if (geoid === null || column === null) {
    return null;
  }
  const moved = MOVED_IN_2026[geoid];
  // A year alone cannot distinguish the rates on either side of August 12.
  if (year === 2026 && moved !== undefined) return null;
  const category = year >= 2027 && moved !== undefined ? moved : CO_COUNTY_CATEGORY[geoid];
  const table = SALARY_TABLES.find((t) => year >= t.firstYear && year <= t.lastYear);
  // A term beginning in 2024 before August 7 takes the four moved counties' earlier category.
  if (
    category === undefined ||
    table === undefined ||
    (year === 2024 && MOVED_IN_2024.has(geoid))
  ) {
    return null;
  }
  const entry = table.rows[category];
  const dollars = entry[column];
  if (dollars === null) {
    return null;
  }
  const quote = column === 'coroner' || column === 'surveyor' ? entry.quotes[1] : entry.quotes[0];
  const current = table.firstYear === 2026;
  const firstDay =
    current && moved !== undefined ? '2026-08-12' : `${String(table.firstYear)}-01-01`;
  const citation = law(
    `C.R.S. 30-2-102(1.5)(a) and (2.3), Legislative Council Staff, ${table.table} category ${category}, ${column} base for terms beginning ${firstDay} through ${String(table.lastYear)}-12-31`,
    current ? CURRENT_SALARY_MEMO : SALARY_MEMO,
    quote,
    firstDay,
    `${String(table.lastYear)}-12-31`,
  );
  return computed({ amountCents: dollars * 100, period: 'year' as const }, citation);
}

// The run plans (PIPE-runplan-format): the generic steps with the sections a county candidate
// reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const AFFILIATED = note(
  law(
    'C.R.S. 1-4-801(3)',
    TITLE_1,
    'No person shall be placed in nomination by petition on behalf of any political party unless the person was affiliated with the political party, as shown in the statewide voter registration system, no later than the first business day of the January immediately preceding the election for which the person desires to be placed in nomination.',
    '2016-05-18',
  ),
);
const UNAFFILIATED_ELIGIBLE = note(
  law(
    'C.R.S. 1-4-802(1)(g)(II)',
    TITLE_1,
    'For general elections, no person shall be placed in nomination by petition unless the person is an eligible elector of the political subdivision or district in which the officer is to be elected and unless the person was registered as affiliated with a minor political party or as unaffiliated, as shown in the statewide voter registration system, no later than the first business day of the January immediately preceding the general election for which the person desires to be placed in nomination;',
    '2024-06-06',
  ),
);
/** The section that offers the assembly and petition routes to the same primary ballot. */
const ASSEMBLY_OR_PETITION = note(
  law(
    'C.R.S. 1-4-102',
    TITLE_1,
    'All candidates for nominations to be made at any primary election shall be placed on the primary election ballot either by certificate of designation by assembly or by petition.',
    '1993-01-01',
  ),
);
const UNAFFILIATED_NOTE = note(UNAFFILIATED_DUE);
const PETITION_NOTE = note(PETITION_DUE);
const WRITE_IN_NOTE = note(WRITE_IN);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The run plans apply from the current party petition section (H.B. 24-1067). */
const RUN_PLAN_VALID_FROM: IsoDate = '2024-08-07';

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const eligibility =
    filer === 'party_primary' ? AFFILIATED : filer === 'independent' ? UNAFFILIATED_ELIGIBLE : null;
  const declaration =
    filer === 'write_in'
      ? WRITE_IN_NOTE
      : filer === 'independent'
        ? UNAFFILIATED_NOTE
        : PETITION_NOTE;
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], eligibility),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? ASSEMBLY_OR_PETITION : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'party_primary'
          ? ASSEMBLY_OR_PETITION
          : filer === 'independent'
            ? UNAFFILIATED_NOTE
            : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const CO_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'sheriff',
  'county-row-other',
  'district-attorney',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent', 'write_in']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(CO_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const coCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [CO_COUNTY_PARTISAN, CO_COUNTY_DENVER],
  trackSets: [CO_COUNTY_PARTISAN, CO_COUNTY_DENVER],
  runPlanOfficeTypes: CO_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) =>
    withPartisanOffice(office, contest, filingTracks(office, contest, holidays)),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
  countyPay: ({ office, year }) => countyPay(office, year),
};
