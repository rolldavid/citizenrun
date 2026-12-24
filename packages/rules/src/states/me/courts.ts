// Maine's courts (D-950): the judges of probate, the one judicial office Maine's voters elect, one in
// each county for four years at the biennial November election. The Supreme Judicial, Superior and
// District Courts are appointed by the Governor. A partisan judge of probate is nominated at the
// June primary by a primary petition, or stands as a non-party candidate by a nomination petition;
// Somerset County's charter makes its county offices non-partisan, on the November ballot only. Every
// candidate may instead file a declaration of write-in candidacy.
import {
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
  TUESDAY,
} from '../../dates.ts';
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'ME';

/** The schedule and the track set of every judge of probate. */
export const ME_COURT_PROBATE = 'me_court_probate';

/**
 * The first contest date the part serves: the first year of the published guides it reproduces, and
 * of the holiday lists a deadline is moved by.
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
/** The text of 21-A M.R.S. §§335 and 722 read took effect on 19 September 2019 (PL 2019, cc. 371, 445). */
const SEPTEMBER_2019_TEXT: IsoDate = '2019-09-19';
/** The write-in declaration's 60-day text took effect on 10 April 2016 (PL 2015, c. 447). */
const APRIL_2016_TEXT: IsoDate = '2016-04-10';
/** The 70-day text took effect on 26 June 2023 (PL 2023, c. 304, Pt. A, §13). */
const JUNE_2023_TEXT: IsoDate = '2023-06-26';
/**
 * PL 2025, c. 397, §44 repealed and replaced §722-A, keeping the 70-day sentence as subsection 1,
 * from the session's general effective date, 24 September 2025.
 */
const SEPTEMBER_2025_TEXT: IsoDate = '2025-09-24';

const STATUTES = 'https://legislature.maine.gov/statutes';
const CONSTITUTION = 'https://lldc.mainelegislature.org/Open/Const/Versions/MeConst_2024_Amd.pdf';
const PL_2015_C447 = 'https://lldc.mainelegislature.org/Open/Laws/2015/2015_PL_c447.pdf';
const PL_2023_C304 = 'https://lldc.mainelegislature.org/Open/Laws/2023/2023_PL_c304.pdf';
const GUIDE_2026 =
  'https://www1.maine.gov/sos/sites/maine.gov.sos/files/inline-files/2026%20Candidates%20Guide%20to%20Ballot%20Access%20Final.pdf';

function statute(title: string, section: string): string {
  return `${STATUTES}/${title}/title${title}sec${section}.html`;
}

function cite(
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

// --- the election dates ---

const PRIMARY_DATE = cite(
  '21-A M.R.S. §339',
  statute('21-A', '339'),
  'The primary election shall be held on the 2nd Tuesday of June of each general election year and is considered to be a separate election for each party which takes part in it.',
  FIRST_SERVED_DATE,
);
const GENERAL_DATE = cite(
  'Me. Const. art. VI, §6',
  CONSTITUTION,
  'on the Tuesday following the first Monday of November, and shall hold their offices for 4 years',
  FIRST_SERVED_DATE,
);

/**
 * The parties qualified for each year's primary, as the Secretary of State's candidate's guide of
 * that year lists them; a later year keeps the last list published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'green_independent', 'libertarian', 'republican']],
  [2024, ['democratic', 'green_independent', 'republican']],
  [2026, ['democratic', 'green_independent', 'libertarian', 'republican']],
]);
const LAST_PARTY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_PARTY_YEAR)) ?? [];
}

/** The 2nd Tuesday of June (21-A M.R.S. §339). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function isNonPartisan(office: OfficeRef): boolean {
  return office.partisan === false;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== ME_COURT_PROBATE) {
    throw new RangeError(`ME courts: unknown schedule ${office.schedule}`);
  }
  if (year < yearOf(FIRST_SERVED_DATE)) {
    throw new RangeError(`ME courts: ${String(year)} is before the first year served`);
  }
  // The general election is biennial, in the even years (21-A M.R.S. §1(19)).
  if (year % 2 !== 0) {
    return [];
  }
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DATE,
    electsOutright: false,
  };
  if (isNonPartisan(office)) {
    return [general];
  }
  const primary = primaryDay(year);
  return [
    ...primaryParties(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DATE,
      electsOutright: false,
    })),
    general,
  ];
}

// --- the papers ---

const ROLL = cite(
  '21-A M.R.S. §6',
  statute('21-A', '6'),
  'When the date on which an act must be performed or an event must take place falls on a Saturday, Sunday or legal holiday, the act shall be performed or the event shall take place on the next following business day.',
  FIRST_SERVED_DATE,
);

const PRIMARY_PETITION_DUE = cite(
  '21-A M.R.S. §335(8)',
  statute('21-A', '335'),
  'a primary petition must be filed in the office of the Secretary of State before 5 p.m. on March 15th of the election year in which it is to be used.',
  SEPTEMBER_2019_TEXT,
);
const PRIMARY_PETITION_OPENS = cite(
  '21-A M.R.S. §335(6)',
  statute('21-A', '335'),
  'a petition may not be signed before January 1st of the election year in which it is to be used.',
  SEPTEMBER_2019_TEXT,
);
const PRIMARY_SIGNATURES = cite(
  '21-A M.R.S. §335(5)(D)',
  statute('21-A', '335'),
  'For a candidate for county office other than county commissioner, at least 150 and not more than 200 voters;',
  SEPTEMBER_2019_TEXT,
);

const NOMINATION_PETITION_DUE = cite(
  '21-A M.R.S. §354(8-A)',
  statute('21-A', '354'),
  'A nomination petition must be filed in the office of the Secretary of State by 5 p.m. on June 1st in the election year in which it is to be used',
  FIRST_SERVED_DATE,
);
const NOMINATION_PETITION_OPENS = cite(
  '21-A M.R.S. §354(6)',
  statute('21-A', '354'),
  'A nomination petition may not be signed before January 1st of the election year in which it is to be used.',
  FIRST_SERVED_DATE,
);
const NOMINATION_SIGNATURES = cite(
  '21-A M.R.S. §354(5)(E)',
  statute('21-A', '354'),
  'For a candidate for county office other than county commissioner or county charter commission member, at least 300 and not more than 400 voters;',
  FIRST_SERVED_DATE,
);

/** The write-in declaration's day before the election, by the text in force. */
const WRITE_IN_DUE: readonly Versioned<{ readonly days: number; readonly citation: Citation }>[] = [
  {
    validFrom: APRIL_2016_TEXT,
    validTo: '2023-06-25',
    rule: {
      days: 60,
      // The session law prints the struck word and the word it enacts side by side.
      citation: cite(
        '21-A M.R.S. §722-A (PL 2015, c. 447, §26)',
        PL_2015_C447,
        'on or before 5 p.m. on the 45th 60th day prior to the election.',
        APRIL_2016_TEXT,
        '2023-06-25',
      ),
    },
  },
  {
    validFrom: JUNE_2023_TEXT,
    validTo: '2025-09-23',
    rule: {
      days: 70,
      // The session law prints the struck word and the word it enacts side by side.
      citation: cite(
        '21-A M.R.S. §722-A (PL 2023, c. 304, Pt. A, §13)',
        PL_2023_C304,
        'on or before 5 p.m. on the 60th 70th day prior to the election.',
        JUNE_2023_TEXT,
        '2025-09-23',
      ),
    },
  },
  {
    validFrom: SEPTEMBER_2025_TEXT,
    validTo: null,
    rule: {
      days: 70,
      citation: cite(
        '21-A M.R.S. §722-A(1)',
        statute('21-A', '722-A'),
        'To be considered a declared write-in candidate, a person must file a declaration of write-in candidacy with the Secretary of State, on a form approved by the Secretary of State, on or before 5 p.m. on the 70th day prior to the election.',
        SEPTEMBER_2025_TEXT,
      ),
    },
  },
];

const CERTIFICATION = cite(
  '21-A M.R.S. §722',
  statute('21-A', '722'),
  'Within 20 days after an election, the Secretary of State shall tabulate the election returns and submit a certified copy of the tabulation to the Governor.',
  SEPTEMBER_2019_TEXT,
);
const PRIMARY_WITHDRAWAL = cite(
  '21-A M.R.S. §371(4)',
  statute('21-A', '371'),
  'The Secretary of State shall remove the name of a candidate for nomination from the primary election ballot but is not required to declare a vacancy if, 70 days or more before the primary election, the candidate dies, becomes disqualified or withdraws and another candidate from the same political party will appear on the ballot for that office.',
  FIRST_SERVED_DATE,
);
const GENERAL_WITHDRAWAL = cite(
  '21-A M.R.S. §374-A(3)(A)',
  statute('21-A', '374-A'),
  'A. The name of a candidate for an office on the general election ballot who withdraws for any reason 70 days or more before the general election must be removed from the ballot.',
  FIRST_SERVED_DATE,
);

const FIVE_PM = '17:00';
const SECRETARY_OF_STATE = 'the Secretary of State';

/** A date the statute fixes, moved by 21-A M.R.S. §6 off a Saturday, Sunday or legal holiday. */
function dueDate(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const value = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return computed(value, value === unrolled ? citation : ROLL);
}

type TrackFields = Pick<
  TrackOut,
  | 'track'
  | 'closesOn'
  | 'closesTime'
  | 'petitionOpens'
  | 'petitionDue'
  | 'signatures'
  | 'whereToFile'
  | 'withdrawalDeadline'
>;

function track(fields: TrackFields): TrackOut {
  return {
    ...fields,
    opensOn: null,
    // Petition/declaration filing; Maine Title 21-A charges no filing fee.
    fee: computed({ kind: 'none' }, fields.closesOn.citation),
    alternatives: [],
  };
}

function range(min: number, max: number, citation: Citation): Computed<SignatureRule> {
  return computed({ kind: 'range', min, max }, citation);
}

/** The primary petition, filed with the Secretary of State by 5 p.m. on March 15 (21-A M.R.S. §335). */
function partyPrimaryTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const due = dueDate(`${String(year)}-03-15`, PRIMARY_PETITION_DUE, holidays);
  return track({
    track: 'party_primary',
    closesOn: due,
    closesTime: computed(FIVE_PM, PRIMARY_PETITION_DUE),
    petitionOpens: computed(`${String(year)}-01-01`, PRIMARY_PETITION_OPENS),
    petitionDue: due,
    signatures: range(150, 200, PRIMARY_SIGNATURES),
    whereToFile: computed(SECRETARY_OF_STATE, PRIMARY_PETITION_DUE),
    withdrawalDeadline: dueDate(daysBefore(contest.date, 70), PRIMARY_WITHDRAWAL, holidays),
  });
}

/**
 * The nomination petition, filed with the Secretary of State by 5 p.m. on June 1 (21-A M.R.S.
 * §354): a non-party candidate's, or a Somerset County candidate's, whose petition the county's
 * charter has drafted for it and whose count no section read states.
 */
function nominationTrack(
  kind: 'independent' | 'nonpartisan',
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  const due = dueDate(`${String(year)}-06-01`, NOMINATION_PETITION_DUE, holidays);
  return track({
    track: kind,
    closesOn: due,
    closesTime: computed(FIVE_PM, NOMINATION_PETITION_DUE),
    petitionOpens: computed(`${String(year)}-01-01`, NOMINATION_PETITION_OPENS),
    petitionDue: due,
    signatures: kind === 'independent' ? range(300, 400, NOMINATION_SIGNATURES) : null,
    whereToFile: computed(SECRETARY_OF_STATE, NOMINATION_PETITION_DUE),
    withdrawalDeadline: dueDate(daysBefore(contest.date, 70), GENERAL_WITHDRAWAL, holidays),
  });
}

/** The declaration of write-in candidacy, due by 5 p.m. on the 60th, from 2023 the 70th, day before. */
function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const { days, citation } = selectVersion(WRITE_IN_DUE, contest.date);
  return track({
    track: 'write_in',
    closesOn: dueDate(daysBefore(contest.date, days), citation, holidays),
    closesTime: computed(FIVE_PM, citation),
    petitionOpens: null,
    petitionDue: null,
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed(SECRETARY_OF_STATE, citation),
    withdrawalDeadline: null,
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== ME_COURT_PROBATE) {
    throw new RangeError(`ME courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (isNonPartisan(office)) {
    // Somerset County's offices appear on the November ballot only.
    return contest.kind === 'general'
      ? [nominationTrack('nonpartisan', contest, holidays), writeInTrack(contest, holidays)]
      : [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(contest, holidays), writeInTrack(contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [nominationTrack('independent', contest, holidays), writeInTrack(contest, holidays)];
  }
  // The judges have no runoff and no special contest of their own.
  return [];
}

/** The tabulation the Secretary of State certifies to the Governor within 20 days (21-A M.R.S. §722). */
function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.schedule !== ME_COURT_PROBATE) {
    throw new RangeError(`ME courts: unknown schedule ${office.schedule}`);
  }
  if (contest.date < FIRST_SERVED_DATE) {
    return null;
  }
  return dueDate(addDays(contest.date, 20), CERTIFICATION, holidays);
}

// --- the run plan (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(sourceUrl: string, quote: string, ruleCitation: string): Note {
  return { quote, sourceUrl, ruleCitation };
}

const ATTORNEY = note(
  statute('4', '301'),
  'Only attorneys at law admitted to the general practice of law in this State and resident in this State may be elected or appointed as judges of probate.',
  '4 M.R.S. §301',
);
const PRIMARY_REQUIRED = note(
  statute('21-A', '331'),
  "A party's nomination of a candidate must be made by primary election, as provided in this Article.",
  '21-A M.R.S. §331(1)',
);
const PRIMARY_SIGNERS = note(
  statute('21-A', '335'),
  'A primary petition may be signed only by the voters of the electoral division that is to make the nomination and who are either enrolled in the party named in the petition or, if the party so elects, unenrolled.',
  '21-A M.R.S. §335(2)',
);
const NOMINATION_SIGNERS = note(
  statute('21-A', '354'),
  'A nomination petition may be signed only by voters of the electoral division which is to make the nomination, except that nomination petitions for presidential electors may be signed by any Maine voter.',
  '21-A M.R.S. §354(2)',
);
const SOMERSET_PETITIONS = note(
  GUIDE_2026,
  'Individuals running for a Somerset County office must request petitions drafted specifically for their county.',
  "Secretary of State, 2026 Candidate's Guide to Ballot Access, County Offices",
);
const PRIMARY_CONSENT = note(
  statute('21-A', '336'),
  "The written consent of each candidate must be filed either with that candidate's primary petition or at any earlier time during which signatures may be collected under section 335 or, if applicable, subchapter 8.",
  '21-A M.R.S. §336',
);
const WRITE_IN_DECLARATION = note(
  statute('21-A', '722-A'),
  'To be considered a declared write-in candidate, a person must file a declaration of write-in candidacy with the Secretary of State, on a form approved by the Secretary of State, on or before 5 p.m. on the 70th day prior to the election.',
  '21-A M.R.S. §722-A(1)',
);
const PRIMARY_FILED = note(
  statute('21-A', '335'),
  PRIMARY_PETITION_DUE.quote,
  '21-A M.R.S. §335(8)',
);
const NOMINATION_FILED = note(
  statute('21-A', '354'),
  NOMINATION_PETITION_DUE.quote,
  '21-A M.R.S. §354(8-A)',
);

/**
 * The run plan quotes the texts in force from 24 September 2025: §335(2) as PL 2025, c. 397, §18
 * amended it, and §722-A(1) as §44 of that law re-enacted it.
 */
const RUN_PLAN_VALID_FROM: IsoDate = SEPTEMBER_2025_TEXT;

const FILERS: ReadonlySet<TrackKind> = new Set([
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
]);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function signersNote(filer: TrackKind): Note | null {
  if (filer === 'party_primary') {
    return PRIMARY_SIGNERS;
  }
  if (filer === 'independent') {
    return NOMINATION_SIGNERS;
  }
  return filer === 'nonpartisan' ? SOMERSET_PETITIONS : null;
}

function filedNote(filer: TrackKind): Note {
  if (filer === 'party_primary') {
    return PRIMARY_FILED;
  }
  return filer === 'write_in' ? WRITE_IN_DECLARATION : NOMINATION_FILED;
}

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    officeTypeId !== 'trial-judge' ||
    filer === null ||
    !FILERS.has(filer) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  const primary = filer === 'party_primary';
  const declaration =
    filer === 'write_in' ? WRITE_IN_DECLARATION : primary ? PRIMARY_CONSENT : NOMINATION_FILED;
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ATTORNEY),
      step('choose_ballot_line', 'partisan', null, [], primary ? PRIMARY_REQUIRED : null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], signersNote(filer)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], filedNote(filer)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // The circulator's oath is sworn before a notary (21-A M.R.S. §§335(7)(A), 354(7)(A)); no
    // section read states a fee for it, and none requires a paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const meCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [ME_COURT_PROBATE],
  trackSets: [ME_COURT_PROBATE],
  runPlanOfficeTypes: ['trial-judge'],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
