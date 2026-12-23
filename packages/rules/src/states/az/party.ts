// Arizona's party offices (D-318, D-950). At the primary the members of each party in each precinct
// choose one precinct committeeman, and one more for each 125 voters registered in the party in the
// precinct (A.R.S. 16-821(A)), for a two-year term from October 1 after the primary (16-822(F)), so
// the seats are elected at the primary of each even-numbered year and the primary elects them
// (D-329). The candidate files the nomination paper and petition with the county elections officer
// in the window of 16-311(A) and 16-314(A), by 5:00 p.m. on its last day (16-311(F)). A precinct
// committeeman's election may be canceled (16-410(A)), so a write-in candidate files by 5:00 p.m. on
// the one hundred sixth day before the primary (16-312(B)(2)). The holidays are the state's, which
// the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, daysBefore, nthWeekdayOfMonth, roll, selectVersion } from '../../dates.ts';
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

const STATE = 'AZ';
const AZLEG = 'https://www.azleg.gov';

/** Laws 2019, chapter 246, which set the primary on the first Tuesday in August. */
export const LAWS_2019_CH_246 = `${AZLEG}/legtext/54leg/1R/laws/0246.htm`;
/** Laws 2024, chapter 1, which set the 2024 primary on 30 July 2024. */
export const LAWS_2024_CH_1 = `${AZLEG}/legtext/56leg/2R/laws/0001.htm`;

/** The schedule of a precinct committeeman: the primary of each even-numbered year. */
export const AZ_PARTY_PRIMARY = 'az_party_primary';
/** The track set of a precinct committeeman: the nomination paper and petition, and the write-in paper. */
export const AZ_PARTY_PRECINCT_COMMITTEE = 'az_party_precinct_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** The first contest year the part serves: the earliest fixtured contest year. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

/** A section of the Arizona Revised Statutes as the Legislature publishes it. */
function arsUrl(title: number, section: string): string {
  return `${AZLEG}/ars/${String(title)}/${section}.htm`;
}

function ars(
  section: string,
  subsection: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  const [title = '', number = ''] = section.split('-');
  return {
    citation: `A.R.S. § ${section}${subsection}`,
    sourceUrl: arsUrl(Number(title), number.padStart(5, '0')),
    quote,
    validFrom,
    validTo,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`AZ party: no rules for ${String(year)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The seats and the primary.

/** The precinct committeemen of each party in each precinct, chosen at the primary. */
export const PRIMARY_ELECTS = ars(
  '16-821',
  '(A)',
  'At the primary election the members of a political party entitled to representation pursuant to section 16-804 residing in each precinct shall choose one of their number as a county precinct committeeman, and the members shall choose one additional precinct committeeman for each one hundred twenty-five voters or major fraction thereof registered in the party in the precinct as reported pursuant to section 16-168, subsection G on January 2 of the year in which the general election is held.',
);
/** The two-year term, from October 1 after one primary to October 1 after the next. */
export const TERM = ars(
  '16-822',
  '(F)',
  'The term of office of a precinct committeeman is two years and begins on October 1 after the primary election at which the precinct committeeman was a candidate and continues until October 1 after the following primary election at which a precinct committeeman is elected.',
);
/** Who may seek the office. */
export const ELIGIBLE = ars(
  '16-822',
  '(A)',
  'Any member of a recognized political party who is a registered voter in the precinct is eligible to seek the office of precinct committeeman of that party in that precinct.',
);

/** Laws 2026, ch. 1 amended 16-201 as an emergency measure, approved 6 February 2026. */
const PRIMARY_JULY_FROM: IsoDate = '2026-02-06';

const PRIMARY_AUGUST: Citation = {
  citation: 'A.R.S. § 16-201 (Laws 2019, ch. 246, sec. 2)',
  sourceUrl: LAWS_2019_CH_246,
  quote:
    'A primary election shall be held On the first Tuesday in August in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  validFrom: SERVED_FROM,
  validTo: '2026-02-05',
};
const PRIMARY_2024: Citation = {
  citation: 'Laws 2024, ch. 1, sec. 20',
  sourceUrl: LAWS_2024_CH_1,
  quote:
    'Notwithstanding section 16-204, Arizona Revised Statutes, as amended by this act, and any other law, the 2024 primary election shall be held on July 30, 2024.',
  validFrom: '2024-02-09',
  validTo: '2024-12-31',
};
export const PRIMARY_JULY = ars(
  '16-201',
  '',
  'A primary election shall be held on the second to last Tuesday in July in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  PRIMARY_JULY_FROM,
);

/**
 * The primary of `year` with the text that dates it: the second to last Tuesday in July from 2026
 * (16-201 as Laws 2026, ch. 1 amended it), 30 July 2024 (Laws 2024, ch. 1, sec. 20), and otherwise
 * the first Tuesday in August (16-201 as Laws 2019, ch. 246 amended it).
 */
export function azPartyPrimary(year: number): Computed<IsoDate> {
  if (year >= 2026) {
    const lastTuesday = nthWeekdayOfMonth(year, 7, TUESDAY, -1);
    return computed(daysBefore(lastTuesday, 7), PRIMARY_JULY);
  }
  if (year === 2024) {
    return computed('2024-07-30', PRIMARY_2024);
  }
  return computed(nthWeekdayOfMonth(year, 8, TUESDAY, 1), PRIMARY_AUGUST);
}

/**
 * The parties whose precinct committeemen are elected. From 2024 the five recognized parties
 * (Mohave County's elections notice: "Arizona recognizes five political parties: No Labels,
 * Republican, Democratic, Libertarian, and Green."); no list of 2022's parties was read, so 2022
 * carries the Democratic and Republican parties only.
 */
const PRIMARY_PARTIES: readonly Versioned<readonly string[]>[] = [
  { validFrom: SERVED_FROM, validTo: '2023-12-31', rule: ['democratic', 'republican'] },
  {
    validFrom: '2024-01-01',
    validTo: null,
    rule: ['democratic', 'green', 'libertarian', 'no_labels', 'republican'],
  },
];

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AZ_PARTY_PRIMARY) {
    throw new RangeError(`AZ party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  // Two-year terms from the primary (16-822(F)), seats counted on January 2 of the general
  // election's year (16-821(A)): the primary of each even-numbered year.
  if (year % 2 !== 0) {
    return [];
  }
  const primary = azPartyPrimary(year);
  return selectVersion(PRIMARY_PARTIES, primary.value).map((party) => ({
    date: primary.value,
    kind: 'primary',
    party,
    dateCitation: primary.citation,
    electsOutright: true,
  }));
}

function isPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && azPartyPrimary(yearOf(contest.date)).value === contest.date;
}

// ---------------------------------------------------------------------------------------------
// Business days (1-243, 1-303).

/** The holidays of the date's year with the years around it, so a roll finds them all. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter((y) => y >= 2021 && y <= LAST_SERVED_YEAR);
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/** The next business day on or after `date` (1-303). */
function nextBusinessDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

// ---------------------------------------------------------------------------------------------
// The nomination paper and petition (16-311(A), (F); 16-314(A)).

export const WINDOW = ars(
  '16-311',
  '(A)',
  "Any person desiring to become a candidate at a primary election for a political party and to have the person's name printed on the official ballot shall be a qualified elector of the party and, not less than one hundred twenty nor more than one hundred fifty days before the primary election, shall sign and cause to be filed a nomination paper",
);
export const COUNTY_FILING = ars(
  '16-311',
  '(F)',
  'The nomination paper of a candidate for superior court judge or for a county, district and precinct office for which the electors of a county or a subdivision of a county other than an incorporated city or town are entitled to vote shall be filed with the county elections officer not later than 5:00 p.m. on the last date for filing as prescribed by subsection A of this section.',
);
export const PETITION_WITH_PAPER = ars(
  '16-314',
  '(A)',
  "Any person desiring to become a candidate at any election and to have the person's name printed on the official ballot shall file, not less than one hundred twenty nor more than one hundred fifty days before the primary election and with the same officer as provided by section 16-311, a nomination petition in addition to the nomination paper required.",
);

/** Days before the primary the window opens (the 150th day) and closes (the 120th). */
const OPENS_DAYS = 150;
const CLOSES_DAYS = 120;

/**
 * The 150th to the 120th day before the primary. The 150th day before a Tuesday is a Saturday; the
 * newest published calendar (2026) gives the first day as the next business day (D-962), as the
 * 2022 calendar did. The 120th day is a Monday, kept on the next business day when it is a holiday
 * (1-303). The signature count is a share of the party's registration in the precinct, or ten,
 * whichever is less (16-322(A)(6)), which `SignatureRule` cannot state, so it is null; no section
 * read charges a fee.
 */
const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

function nominationTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const closes = nextBusinessDay(daysBefore(primary, CLOSES_DAYS), holidays);
  return {
    track: 'party_primary',
    opensOn: computed(nextBusinessDay(daysBefore(primary, OPENS_DAYS), holidays), WINDOW),
    closesOn: computed(closes, WINDOW),
    closesTime: computed('17:00', COUNTY_FILING),
    petitionOpens: null,
    petitionDue: computed(closes, PETITION_WITH_PAPER),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county elections officer', COUNTY_FILING),
    withdrawalDeadline: null,
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in nomination paper (16-312(B)(2), 16-410(A)).

/**
 * A precinct committeeman's election is one the board of supervisors may cancel, so the write-in
 * candidate files by the one hundred sixth day before it. The day was set by Laws 2021, ch. 230
 * (from the seventy-sixth), before the first served contest; the current text is cited.
 */
export const WRITE_IN_DEADLINE = ars(
  '16-312',
  '(B)(2)',
  'A candidate running as a write-in candidate for an election that may be canceled pursuant to section 16-410 shall file the nomination paper not later than 5:00 p.m. on the one hundred sixth day before the election.',
);
/** The elections 16-410 lets the board cancel include those held under 16-822. */
export const CANCELABLE = ars(
  '16-410',
  '(A)',
  'Notwithstanding any other law, in any election that is to be held pursuant to title 15 or 48 or section 16-822, if the total of the number of persons who file a nomination petition for a candidate and the number of persons who file a nomination paper for a write-in candidate as prescribed by chapter 3, articles 2 and 3 of this title is less than or equal to the number of positions to be filled at the election for which the nomination petition or nomination paper is filed, the county board of supervisors may cancel the election no earlier than one hundred five days before the election',
);

/** Days before the primary of the write-in deadline. */
const WRITE_IN_DAYS = 106;

// § 16-312(B)(2) replaces the close for cancelable elections. The 150-day
// statutory floor in (B) is distinct from the day an office opens to visitors.
// Limit that reading to counties also publishing it for precinct write-ins
// (Feb 21–Apr 6 in 2026). Santa Cruz, for example, publishes Feb 23 instead.
// Maricopa, 2026 Precinct Committeeman Handbook, nomination forms table:
// https://elections.maricopa.gov/asset/jcr%3Ad3d305eb-c661-4835-92a9-04c122a99a8e/2026%20Precinct%20Committeeman%20Handbook.pdf
// https://www.pinal.gov/1195/Precinct-Committeemen
// https://www.cochise.az.gov/DocumentCenter/View/24758/2026-Candidate-Handbook-PDF
const STATUTORY_START_COUNTIES = new Set(['04003', '04013', '04021']);
const WRITE_IN_OPENS = ars(
  '16-312',
  '(B) (statutory start, check county filing hours)',
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election',
  PRIMARY_JULY_FROM,
  '2028-07-18',
);
const WRITE_IN_COUNTY = ars(
  '16-311',
  '(F) via § 16-312(C) (filing officer only)',
  'The nomination paper of a candidate for superior court judge or for a county, district and precinct office for which the electors of a county or a subdivision of a county other than an incorporated city or town are entitled to vote shall be filed with the county elections officer',
  PRIMARY_JULY_FROM,
);

// Apply the procedure to a regular precinct contest only. The configured
// party key alone cannot prove continued representation under § 16-804.
function regularPrecinct(office: OfficeRef, contest: ContestRef): boolean {
  return (
    office.state === STATE &&
    office.jurisdictionKind === 'party' &&
    office.officeTypeId === PARTY_OFFICE_TYPE &&
    office.templateKey === 'precinct-committeeman' &&
    office.schedule === AZ_PARTY_PRIMARY &&
    office.partisan === true &&
    office.countyGeoid !== null &&
    /^040(?:0[13579]|1[123579]|2[1357])$/.test(office.countyGeoid) &&
    contest.date >= PRIMARY_JULY_FROM &&
    yearOf(contest.date) % 2 === 0 &&
    contest.party !== null &&
    selectVersion(PRIMARY_PARTIES, contest.date).includes(contest.party)
  );
}

/** The 106th day before a Tuesday is a Monday, kept on the next business day when it is a holiday. */
function writeInTrack(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const primary = contest.date;
  const regular = regularPrecinct(office, contest);
  return {
    track: 'write_in',
    opensOn:
      regular &&
      office.countyGeoid !== null &&
      STATUTORY_START_COUNTIES.has(office.countyGeoid) &&
      WRITE_IN_OPENS.validTo !== null &&
      primary <= WRITE_IN_OPENS.validTo
        ? computed(daysBefore(primary, OPENS_DAYS), WRITE_IN_OPENS)
        : null,
    closesOn: computed(
      nextBusinessDay(daysBefore(primary, WRITE_IN_DAYS), holidays),
      WRITE_IN_DEADLINE,
    ),
    closesTime: computed('17:00', WRITE_IN_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_DEADLINE),
    alternatives: [],
    whereToFile: regular ? computed('the county elections officer', WRITE_IN_COUNTY) : null,
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== AZ_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`AZ party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  // The primary elects the seats; no runoff follows it (the most votes win, 16-645(A)).
  if (!isPrimary(contest)) {
    return [];
  }
  return [nominationTrack(contest.date, holidays), writeInTrack(office, contest, holidays)];
}

/**
 * The board of supervisors canvasses the primary and delivers it to the Secretary of State within
 * thirteen days (16-645(B)), which fixes no day of the canvass itself, so none is given (D-322).
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== AZ_PARTY_PRIMARY) {
    throw new RangeError(`AZ party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  return null;
}

// ---------------------------------------------------------------------------------------------
// The run plan (PIPE-runplan-format, D-479).

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The run plan of a precinct committeeman on the primary ballot: the paper and petition together. */
const PARTY_OFFICE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(PETITION_WITH_PAPER),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No notary or paid notice cost is stated by a section read here.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  },
};

const REVIEWED_FROM = '2026-12-20';
const PETITION_RANGE = ars(
  '16-322',
  '(A)(6)',
  'If for a candidate for county precinct committeeman, at least two percent but not more than ten percent of the party voter registration in the precinct or ten signatures, whichever is less.',
  REVIEWED_FROM,
);
// Keep the formula visible on an unconditional step. We have no party
// registration denominator, so the numeric signature requirement stays null.
const CURRENT_PAPER_PLAN: RunPlanTemplate = {
  ...PARTY_OFFICE_PLAN.rule,
  validFrom: REVIEWED_FROM,
  steps: PARTY_OFFICE_PLAN.rule.steps.map((item) =>
    item.id === 'prepare_declaration' ? { ...item, note: note(PETITION_RANGE) } : item,
  ),
};

const WRITE_IN_PLAN: RunPlanTemplate = {
  ...PARTY_OFFICE_PLAN.rule,
  validFrom: REVIEWED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
    step('choose_ballot_line', 'partisan', null, [], note(PRIMARY_ELECTS)),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step(
      'prepare_declaration',
      'always',
      'closes_on',
      ['declaration'],
      note(
        ars(
          '16-312',
          '(A)',
          'The person shall file a nomination paper, signed by the candidate',
          REVIEWED_FROM,
        ),
      ),
    ),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(WRITE_IN_DEADLINE)),
    step(
      'confirm_on_ballot',
      'always',
      null,
      [],
      note(
        ars(
          '16-312',
          '(E)',
          'The election board inspector shall post the notice of official write-in candidates in a conspicuous location within the polling place.',
          REVIEWED_FROM,
        ),
      ),
    ),
  ],
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || on < PARTY_OFFICE_PLAN.validFrom) return null;
  if (track === 'write_in') return on >= REVIEWED_FROM ? WRITE_IN_PLAN : null;
  if (track !== 'party_primary') return null;
  return on >= REVIEWED_FROM ? CURRENT_PAPER_PLAN : PARTY_OFFICE_PLAN.rule;
}

export const azPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [AZ_PARTY_PRIMARY],
  trackSets: [AZ_PARTY_PRECINCT_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
