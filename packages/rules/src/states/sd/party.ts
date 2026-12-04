// South Dakota's party offices (D-318, D-950). SDCL 12-5-2 lets each party elect its precinct
// committeemen and committeewomen at each primary when its constitution or bylaws so provide; the
// candidate files a statement with the county auditor by the last Tuesday in March (12-5-4), and the
// plurality of the party's primary vote elects (12-5-13; D-329). The primary is held in June of every
// even-numbered year (12-2-1), so the schedule gives a contest in even years only. No write-in vote is
// counted (12-20-21.2), so the track set gives no write-in track.
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

const STATUTES = 'https://sdlegislature.gov/api/Statutes/';

/** The schedule of a precinct committee seat: the party's primary in each even-numbered year. */
export const SD_PARTY_PRIMARY = 'sd_party_primary';
/** The track set of a precinct committee seat: the statement of candidacy filed with the county auditor. */
export const SD_PARTY_PRECINCT_COMMITTEE = 'sd_party_precinct_committee';

/** The office type whose run plan the part answers. */
export const PRECINCT_COMMITTEE_TYPE = 'party-precinct-committee';

/**
 * The parties whose precinct committee seats are on the primary ballot: the one party the Secretary
 * of State's 2024 and 2026 "Offices to be filled" pages show electing them there (12-5-2 leaves the
 * choice to each party's constitution or bylaws).
 */
export const PRIMARY_PARTIES = ['republican'] as const;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** Every text below applies to the contests of the years the part serves. */
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

function cite(section: string, quote: string): Citation {
  return {
    citation: `SDCL ${section}`,
    sourceUrl: `${STATUTES}${section}.html`,
    quote,
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

/** The primary's date: the first Tuesday after the first Monday in June of every even-numbered year. */
export const PRIMARY_DATE = cite(
  '12-2-1',
  'The primary election provided for in chapter 12-6 shall be held at the regular polling place in every voting precinct throughout the state on the first Tuesday after the first Monday in June of every even-numbered year.',
);
/** Each party's option to elect its precinct committee members at the primary. */
export const PARTY_OPTION = cite(
  '12-5-2',
  "Each political party may elect precinct committeemen and precinct committeewomen at each primary election. If a party chooses to elect precinct committeemen and committeewomen at the primary election pursuant to §§ 12-5-4 to 12-5-13, inclusive, the party shall provide for such election in the party's constitution or bylaws.",
);
/** The statement of candidacy, its office and its deadline. */
export const STATEMENT_DEADLINE = cite(
  '12-5-4',
  'A candidate for party precinct committeeman or committeewoman shall file a statement in writing, with the county auditor of the county in which he or she is a candidate, not later than the last Tuesday in March before the primary election.',
);
/** The statement stands for the nominating petition: no signatures are gathered. */
export const STATEMENT_IS_PETITION = cite(
  '12-5-4',
  'The statement, when properly filed, operates as a nominating petition for that office.',
);
/** The plurality of the party's primary vote elects, for two years. */
export const PLURALITY_ELECTS = cite(
  '12-5-13',
  "The person receiving the highest number of votes of his or her party, shall be declared elected precinct committeeman and committeewoman respectively, of their party, and shall hold such position for two years, or until his or her successor is elected unless otherwise provided by the party's Constitution or bylaws.",
);
/** The county canvass, within six calendar days of the election. */
export const COUNTY_CANVASS = cite(
  '12-20-36',
  'Within six calendar days after the close of any election, the officer in charge of the election, with the assistance of a majority of the governing board as the canvassing board, shall make the canvass of votes.',
);
/** No write-in vote is counted, so no write-in track exists. */
export const NO_WRITE_IN = cite(
  '12-20-21.2',
  "If a name is written on a ballot in an attempt to cast a write-in-vote, the write-in vote may not be counted. However, all other votes for which the voter's intent may be determined shall be counted.",
);

/** Days from election day to the last day of the county canvass (12-20-36). */
const CANVASS_DAYS = 6;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`SD party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary of `year` (12-2-1), or null in an odd-numbered year. */
export function primaryDate(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== SD_PARTY_PRIMARY) {
    throw new RangeError(`SD party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const date = primaryDate(year);
  if (date === null) {
    return [];
  }
  // The primary elects the seat outright: the plurality of the party's vote (12-5-13; D-329).
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DATE,
    electsOutright: true,
  }));
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== SD_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`SD party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (contest.kind !== 'primary' || primaryDate(year) !== contest.date) {
    return [];
  }
  // The last Tuesday in March is a named day, not the end of a computed period, and no legal
  // holiday of SDCL 1-5-1 falls in late March: the date is never moved.
  const closesOn = nthWeekdayOfMonth(year, 3, TUESDAY, -1);
  return [
    {
      track: 'party_primary',
      opensOn: null,
      closesOn: computed(closesOn, STATEMENT_DEADLINE),
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      fee: null,
      signatures: computed({ kind: 'none' }, STATEMENT_IS_PETITION),
      alternatives: [],
      whereToFile: computed('the county auditor', STATEMENT_DEADLINE),
      withdrawalDeadline: null,
    },
  ];
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== SD_PARTY_PRIMARY) {
    throw new RangeError(`SD party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  if (contest.kind !== 'primary' || primaryDate(yearOf(contest.date)) !== contest.date) {
    return null;
  }
  return computed(addDays(contest.date, CANVASS_DAYS), COUNTY_CANVASS);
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

/** The precinct committee candidate's run plan: the statement of candidacy is the whole filing. */
const PRECINCT_COMMITTEE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'SD',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], PARTY_OPTION),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], STATEMENT_IS_PETITION),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], STATEMENT_DEADLINE),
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
  if (officeTypeId !== PRECINCT_COMMITTEE_TYPE || track !== 'party_primary') {
    return null;
  }
  if (on < PRECINCT_COMMITTEE_PLAN.validFrom) {
    return null;
  }
  return selectVersion([PRECINCT_COMMITTEE_PLAN], on);
}

export const sdPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [SD_PARTY_PRIMARY],
  trackSets: [SD_PARTY_PRECINCT_COMMITTEE],
  runPlanOfficeTypes: [PRECINCT_COMMITTEE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
