// Oregon's party offices (D-318, D-950). At the primary, on the third Tuesday in May of each
// even-numbered year (ORS 254.056(2)), a major political party elects its precinct committeepersons
// (248.015(1)); the primary elects the seat (D-329). The candidate files a declaration of candidacy
// with the county elections official (249.035(2)) from the 250th to the 70th day before the primary
// (249.037(3)), by 5 p.m. and, when the day due is a Saturday, Sunday or holiday, on the next
// business day (246.021(1)), with no filing fee (249.056(2)). A write-in candidate files a
// declaration of write-in candidacy by 8 p.m. on election day (248.019(1)).
import { TUESDAY, addDays, nthWeekdayOfMonth, roll, selectVersion } from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';

/** The schedule of a precinct committeeperson: the primary in each even-numbered year. */
export const OR_PARTY_PRIMARY = 'or_party_primary';
/** The track set of a precinct committeeperson: the declaration of candidacy and the write-in declaration. */
export const OR_PARTY_PRECINCT_COMMITTEE = 'or_party_precinct_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/**
 * The parties that elect precinct committeepersons at the primary: the two the Elections Division's
 * filing form (SEL 105) offers. A major party that tells the Secretary of State it is not subject to
 * ORS 248.012 to 248.315 elects none (248.007(2)).
 */
export const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/**
 * The first contest date the certificate of election of 248.023(1) is given for: the section was
 * last amended in 2022 (2022 c.84), and the text in force for the 2022 primary was not read.
 */
export const CERTIFICATE_FROM: IsoDate = '2023-01-01';

function cite(
  citation: string,
  chapter: number,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
): Citation {
  return {
    citation,
    sourceUrl: `${ORS}ors${String(chapter)}.html`,
    quote,
    validFrom,
    validTo: null,
  };
}

/** The primary's date: the third Tuesday in May of each even-numbered year. */
export const PRIMARY_DATE = cite(
  'ORS 254.056(2)',
  254,
  'The primary election shall be held on the third Tuesday in May of each even-numbered year. At the primary election precinct committeepersons shall be elected and major political party candidates shall be nominated for offices to be filled at the general election held in that year.',
);
/** A major party elects its precinct committeepersons at the primary. */
export const PRIMARY_ELECTS = cite(
  'ORS 248.015(1)',
  248,
  'At the primary election a major political party shall elect from its members a precinct committeeperson for every 250 electors, or major fraction thereof, who are registered in the precinct 251 days before the primary election.',
);
/** Who may file: a party member registered in the precinct or one near it. */
export const QUALIFICATIONS = cite(
  'ORS 248.015(2)',
  248,
  'A member of a major political party who meets the party membership requirements set forth in ORS 249.046 may become a candidate for precinct committeeperson of the precinct in which the person is registered, of a precinct within the same county adjoining that precinct or of a precinct that is both in the same county and state Representative district as the precinct in which the person is registered, by filing a declaration of candidacy described in ORS 249.031, except as provided in subsection (3) of this section.',
);
/** The declaration window: the 250th to the 70th day before the primary. */
export const WINDOW = cite(
  'ORS 249.037(3)',
  249,
  'A declaration of candidacy for the office of precinct committeeperson shall be filed not sooner than the 250th day and not later than the 70th day before the date of the primary election.',
);
/** The filing hour, and the next business day when the day due is not one. */
export const FILING_HOUR = cite(
  'ORS 246.021(1)',
  246,
  'an election document and an accompanying payment of fees required to be filed with the Secretary of State, county clerk or other filing officer must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due or, if the day due is a Saturday, Sunday or holiday, on the next business day.',
);
/** The declaration is filed with the county elections official. */
export const WHERE_TO_FILE = cite(
  'ORS 249.035(2)',
  249,
  'County office or precinct committeeperson shall be filed with the county elections official.',
);
/** No filing fee for a precinct committeeperson. */
export const NO_FEE = cite(
  'ORS 249.056(2)',
  249,
  'No filing fee shall be required of persons filing a declaration of candidacy for precinct committeeperson or justice of the peace.',
);
/** The withdrawal deadline: the 67th day before the primary. */
export const WITHDRAWAL = cite(
  'ORS 249.170(1)',
  249,
  'A candidate who has filed a declaration of candidacy or a nominating petition may withdraw not later than the 67th day before the date of the primary election by filing a statement of withdrawal with the filing officer with whom the declaration or petition was filed.',
);
/** The declaration of write-in candidacy: by 8 p.m. on the date of the election. */
export const WRITE_IN_DEADLINE = cite(
  'ORS 248.019(1)',
  248,
  'Subject to ORS 248.015 (4), a person may participate as a write-in candidate for precinct committeeperson by filing with the county elections official a declaration of write-in candidacy. The declaration shall be made on a form prescribed by the Secretary of State by rule and must be filed no later than 8 p.m. on the date of the election.',
);
/** The certificate of election, mailed by the 27th day after the primary. */
export const CERTIFICATE = cite(
  'ORS 248.023(1)',
  248,
  'Not later than the 27th day after a primary election, the county elections official shall mail a certificate of election to each newly elected precinct committeeperson within the county.',
  CERTIFICATE_FROM,
);

/** Days back from the primary to the first day to file. */
const OPENS_DAYS = 250;
/** Days back from the primary to the last day to file. */
const CLOSES_DAYS = 70;
/** Days back from the primary to the last day to withdraw. */
const WITHDRAWAL_DAYS = 67;
/** Days from the primary to the last day to mail the certificates of election. */
const CERTIFICATE_DAYS = 27;
/** The hours 246.021(1) and 248.019(1) state. */
const FIVE_PM = '17:00';
const EIGHT_PM = '20:00';
const COUNTY_ELECTIONS_OFFICIAL = 'the county elections official';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`OR party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary of `year` (254.056(2)), or null in an odd-numbered year. */
export function primaryDate(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== OR_PARTY_PRIMARY) {
    throw new RangeError(`OR party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const date = primaryDate(year);
  if (date === null) {
    return [];
  }
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DATE,
    electsOutright: true,
  }));
}

function isPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && primaryDate(yearOf(contest.date)) === contest.date;
}

/** A day due, kept on the next business day when it is a Saturday, Sunday or holiday (246.021(1)). */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

/** The declaration of candidacy, in the window of 249.037(3). */
function declarationTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'party_primary',
    opensOn: computed(addDays(primary, -OPENS_DAYS), WINDOW),
    closesOn: computed(due(addDays(primary, -CLOSES_DAYS), holidays), WINDOW),
    closesTime: computed(FIVE_PM, FILING_HOUR),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, NO_FEE),
    alternatives: [],
    whereToFile: computed(COUNTY_ELECTIONS_OFFICIAL, WHERE_TO_FILE),
    withdrawalDeadline: computed(due(addDays(primary, -WITHDRAWAL_DAYS), holidays), WITHDRAWAL),
  };
}

/** The declaration of write-in candidacy, by 8 p.m. on the primary's own date (248.019(1)). */
function writeInTrack(primary: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(primary, WRITE_IN_DEADLINE),
    closesTime: computed(EIGHT_PM, WRITE_IN_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_DEADLINE),
    alternatives: [],
    whereToFile: computed(COUNTY_ELECTIONS_OFFICIAL, WRITE_IN_DEADLINE),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== OR_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`OR party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return [];
  }
  return [declarationTrack(contest.date, holidays), writeInTrack(contest.date)];
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== OR_PARTY_PRIMARY) {
    throw new RangeError(`OR party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest) || contest.date < CERTIFICATE_FROM) {
    return null;
  }
  return computed(addDays(contest.date, CERTIFICATE_DAYS), CERTIFICATE);
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Citation | null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note:
      note === null
        ? null
        : { quote: note.quote, sourceUrl: note.sourceUrl, ruleCitation: note.citation },
  };
}

/** The run plan of a precinct committeeperson on the primary ballot: the declaration, no fee. */
const PARTY_OFFICE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'OR',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFICATIONS),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  },
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary') {
    return null;
  }
  if (on < PARTY_OFFICE_PLAN.validFrom) {
    return null;
  }
  return selectVersion([PARTY_OFFICE_PLAN], on);
}

export const orPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [OR_PARTY_PRIMARY],
  trackSets: [OR_PARTY_PRECINCT_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
