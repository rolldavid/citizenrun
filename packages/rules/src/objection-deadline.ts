// Statutory objection and challenge deadlines computed from the filing closing day, withdrawal
// deadline, or election date (D-330):
// - Illinois: 5 business days after the last day for filing (10 ILCS 5/10-8).
// - Ohio: 74th day before primary at 4 p.m. (R.C. 3513.05), 74th day before general for
//   nonpartisan petitions (R.C. 3513.263), July 30 or 12 weeks after presidential primary at 4 p.m.
//   for independent petitions (R.C. 3513.262), and 67th day before election at 4 p.m. for write-in
//   declarations (R.C. 3513.041), each rolled off Sundays and legal holidays under R.C. 1.14.
// - Missouri: 30 days after the final filing date for primary candidates, and 5 days after the
//   10th-Tuesday candidate certification deadline for general elections (RSMo 115.526.2,
//   RSMo 115.125.1, RSMo 115.401), excluding Sunday under RSMo 1.040.
// - Nevada cities only: 5 days after the last day to withdraw under NRS 293C.195, rolled to the
//   next business day under NRS 293.1275(2) (NRS 293C.186(1)).
import type { StateHolidays } from './compose.ts';
import {
  addDays,
  daysBefore,
  firstWeekdayAfter,
  isBusinessDay,
  MONDAY,
  nthWeekdayOfMonth,
  roll,
  SUNDAY,
  TUESDAY,
  weekdayOf,
} from './dates.ts';
import type { Citation, Computed, ContestRef, IsoDate, OfficeRef, TrackOut } from './types.ts';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** Counts `count` business days strictly after `date`, checking each day's own year calendar. */
function businessDaysAfter(date: IsoDate, count: number, holidays: StateHolidays): IsoDate {
  let day = date;
  let left = count;
  while (left > 0) {
    day = addDays(day, 1);
    if (isBusinessDay(day, holidays(yearOf(day)))) {
      left -= 1;
    }
  }
  return day;
}

// ---------------------------------------------------------------------------------------------
// Illinois (10 ILCS 5/10-8)

const IL_OBJECTION = cite(
  '10 ILCS 5/10-8',
  'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K10-8.htm',
  'Except as otherwise provided in this Code, certificates of nomination and nomination papers, and petitions to submit public questions to a referendum, being filed as required by this Code, and being in apparent conformity with the provisions of this Code, shall be deemed to be valid unless objection thereto is duly made in writing within 5 business days after the last day for filing the certificate of nomination or nomination papers or petition for a public question',
  '2014-01-01',
);

function ilObjection(track: TrackOut, holidays: StateHolidays): Computed<IsoDate> | null {
  if (track.track === 'write_in' || track.track === 'incumbent') {
    return null;
  }
  return {
    value: businessDaysAfter(track.closesOn.value, 5, holidays),
    citation: IL_OBJECTION,
  };
}

// ---------------------------------------------------------------------------------------------
// Ohio (R.C. 3513.05, 3513.263, 3513.262, 3513.041; rolled off Sunday/holiday under R.C. 1.14)

const ORC = 'https://codes.ohio.gov/ohio-revised-code';
const OH_PRIMARY_PROTEST = cite(
  'R.C. 3513.05',
  `${ORC}/section-3513.05`,
  'The protest shall be in writing, and shall be filed not later than four p.m. of the seventy-fourth day before the day of the primary election.',
  '2014-02-05',
);
const OH_NONPARTISAN_PROTEST = cite(
  'R.C. 3513.263',
  `${ORC}/section-3513.263`,
  'Written protests against such nominating petitions may be filed by any qualified elector eligible to vote for the candidate whose nominating petition the elector objects to, not later than the seventy-fourth day before the general election.',
  '2010-07-02',
);
const OH_INDEPENDENT_PROTEST = cite(
  'R.C. 3513.262',
  `${ORC}/section-3513.262`,
  'Written protests against nominating petitions may be filed by any qualified elector eligible to vote for the candidate whose nominating petition the elector objects to, not later than four p.m. of the thirtieth day of July, or if the primary election was a presidential primary election, not later than the end of the twelfth week after the day of that election.',
  '2010-07-02',
);
const OH_WRITE_IN_PROTEST = cite(
  'R.C. 3513.041',
  `${ORC}/section-3513.041`,
  'Protests against the candidacy of any person filing a declaration of intent to be a write-in candidate may be filed by any qualified elector who is eligible to vote in the election at which the candidacy is to be considered. The protest shall be in writing and shall be filed not later than four p.m. of the sixty-seventh day before the day of the election.',
  '2010-07-02',
);

function ohNextOpenDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  let day = date;
  for (;;) {
    const year = yearOf(day);
    const isHoliday = holidays(year).holidays.some((h) => h.date === day);
    if (weekdayOf(day) !== SUNDAY && !isHoliday) {
      return day;
    }
    day = addDays(day, 1);
  }
}

function ohPresidentialPrimaryDay(year: number): IsoDate {
  // R.C. 3501.01(E)(2): third Tuesday after the first Monday in March.
  const firstMonday = nthWeekdayOfMonth(year, 3, MONDAY, 1);
  return addDays(firstWeekdayAfter(firstMonday, TUESDAY), 14);
}

function ohObjection(
  contest: ContestRef,
  track: TrackOut,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  switch (track.track) {
    case 'party_primary':
      return {
        value: ohNextOpenDay(daysBefore(contest.date, 74), holidays),
        citation: OH_PRIMARY_PROTEST,
      };
    case 'nonpartisan':
      return {
        value: ohNextOpenDay(daysBefore(contest.date, 74), holidays),
        citation: OH_NONPARTISAN_PROTEST,
      };
    case 'independent': {
      const year = yearOf(contest.date);
      const unrolled =
        year % 4 === 0 ? addDays(ohPresidentialPrimaryDay(year), 84) : `${String(year)}-07-30`;
      return {
        value: ohNextOpenDay(unrolled, holidays),
        citation: OH_INDEPENDENT_PROTEST,
      };
    }
    case 'write_in':
      return {
        value: ohNextOpenDay(daysBefore(contest.date, 67), holidays),
        citation: OH_WRITE_IN_PROTEST,
      };
    case 'incumbent':
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Missouri (RSMo 115.526.2; RSMo 115.125.1 / 115.401; RSMo 1.040 excludes Sunday)

const MO_115_526_URL = 'https://revisor.mo.gov/main/OneSection.aspx?section=115.526';
const MO_PRIMARY_CHALLENGE = cite(
  'RSMo 115.526.2',
  MO_115_526_URL,
  'In the case of challenge to a candidate for nomination in a primary election, the petition shall be filed not later than thirty days after the final date for filing for such election.',
  '2014-08-28',
);
const MO_GENERAL_CHALLENGE = cite(
  'RSMo 115.526.2; RSMo 115.125.1; RSMo 1.040',
  MO_115_526_URL,
  'Except as otherwise provided by law, in the case of challenge to a candidate for election to an office in a general or special election, the petition shall be filed not later than five days after the latest date for certification of a candidate by the officer responsible for issuing such certification.',
  '2014-08-28',
);
const MO_NOVEMBER_GENERAL_CHALLENGE = cite(
  'RSMo 115.526.2; RSMo 115.401; RSMo 1.040',
  MO_115_526_URL,
  'Except as otherwise provided by law, in the case of challenge to a candidate for election to an office in a general or special election, the petition shall be filed not later than five days after the latest date for certification of a candidate by the officer responsible for issuing such certification.',
  '2014-08-28',
);

/** RSMo 1.040: if the last day is Sunday, it is excluded and the deadline moves to Monday. */
function moExcludeSunday(date: IsoDate): IsoDate {
  return weekdayOf(date) === SUNDAY ? addDays(date, 1) : date;
}

function moObjection(contest: ContestRef, track: TrackOut): Computed<IsoDate> | null {
  if (track.track === 'write_in' || track.track === 'incumbent') {
    return null;
  }
  if (contest.kind === 'primary') {
    return {
      value: moExcludeSunday(addDays(track.closesOn.value, 30)),
      citation: MO_PRIMARY_CHALLENGE,
    };
  }
  if (contest.kind === 'general') {
    // Both April local elections (RSMo 115.125.1) and November general elections (RSMo 115.401)
    // certify candidates not later than the 10th Tuesday (70 days) before election day.
    const certificationDay = daysBefore(contest.date, 70);
    const citation =
      contest.date.slice(5, 7) === '11' ? MO_NOVEMBER_GENERAL_CHALLENGE : MO_GENERAL_CHALLENGE;
    return {
      value: moExcludeSunday(addDays(certificationDay, 5)),
      citation,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Nevada cities only (NRS 293C.186(1) + NRS 293.1275(2))

const NV_CITY_CHALLENGE = cite(
  'NRS 293C.186(1)',
  'https://www.leg.state.nv.us/NRS/NRS-293C.html',
  'After a person files a declaration of candidacy to be a candidate for an office, and not later than 5 days after the last day the person may withdraw his or her candidacy pursuant to NRS 293C.195, an elector may file with the city clerk a written challenge of the person on the grounds that the person fails to meet any qualification required for the office pursuant to the Constitution or laws of this State.',
  '2021-07-01',
);

function nvCityObjection(
  office: OfficeRef,
  track: TrackOut,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  // NRS 293C.186 applies to city offices only.
  if (
    office.jurisdictionKind !== 'city' ||
    track.track === 'write_in' ||
    track.withdrawalDeadline === null
  ) {
    return null;
  }
  const unrolled = addDays(track.withdrawalDeadline.value, 5);
  return {
    value: roll(unrolled, 'next_business_day', holidays(yearOf(unrolled))),
    citation: NV_CITY_CHALLENGE,
  };
}

// ---------------------------------------------------------------------------------------------
// Public entry points

/**
 * Computes the statutory objection/challenge deadline for a filing track in states with encoded
 * objection rules (IL, OH, MO, and NV cities), or null otherwise.
 */
export function computeObjectionDeadline(input: {
  readonly state: string;
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly track: TrackOut;
  readonly holidays: StateHolidays;
}): Computed<IsoDate> | null {
  const { state, office, contest, track, holidays } = input;
  switch (state) {
    case 'IL':
      return ilObjection(track, holidays);
    case 'OH':
      return ohObjection(contest, track, holidays);
    case 'MO':
      return moObjection(contest, track);
    case 'NV':
      return nvCityObjection(office, track, holidays);
    default:
      return null;
  }
}

/** Attaches `objectionDeadline` to each track when a statutory rule applies and none is already set. */
export function withObjectionDeadlines(input: {
  readonly state: string;
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly tracks: readonly TrackOut[];
  readonly holidays: StateHolidays;
}): readonly TrackOut[] {
  const { state, office, contest, tracks, holidays } = input;
  if (state !== 'IL' && state !== 'OH' && state !== 'MO' && state !== 'NV') {
    return tracks;
  }
  return tracks.map((track) => {
    if (track.objectionDeadline !== undefined) {
      return track;
    }
    const deadline = computeObjectionDeadline({ state, office, contest, track, holidays });
    return deadline === null ? track : { ...track, objectionDeadline: deadline };
  });
}
