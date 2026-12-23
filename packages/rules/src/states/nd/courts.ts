// North Dakota's courts family part (D-950): the five justices of the Supreme Court, elected
// statewide to ten-year terms "so arranged that one justice is elected every two years" (N.D.
// Const. art. VI, § 7), and the district judges, each judgeship of a judicial district a separate
// office (N.D. Sup. Ct. Admin. R. 7(a)) elected by the district's electors to a six-year term (art.
// VI, § 9). Every judge stands on the no-party primary ballot of the second Tuesday in June
// (N.D.C.C. §§ 16.1-11-01, 16.1-11-08); the two who receive the most votes for a seat are the
// nominees at the November general election (§ 16.1-11-37), and no independent may be nominated for
// a no-party office (§ 16.1-12-02). A candidate files a nominating petition of at least three hundred
// signers with the Secretary of State before 4 p.m. of the sixty-fourth day before the primary
// (§ 16.1-11-06); a write-in candidate files a certificate by 4 p.m. on the twenty-first day before
// either election (§ 16.1-12-02.2(1)). A day the code fixes that falls on a Saturday or a holiday
// moves to the next business day (§ 1-03-05). The state canvassing board meets not later than
// seventeen days after the election (§ 16.1-15-35).
//
// Which years a judgeship is elected in: a vacancy is filled by appointment until a general
// election at least two years later, and the judge then elected serves the rest of the term (art.
// VI, § 13), so the six-year rotation of each judgeship is read from the Secretary of State's
// calendars, which list the judgeships on each year's ballot. A judgeship no calendar read lists
// has no contest of its own (D-923) unless the office carries a derived cycle (D-942).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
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

/** The Supreme Court's five justices, one statewide office with five staggered seats. */
export const ND_COURT_SUPREME = 'nd_court_supreme';
/** A judgeship of a judicial district. */
export const ND_COURT_DISTRICT = 'nd_court_district';
/** The no-party petition for the primary and the write-in certificates. */
export const ND_COURT_JUDICIAL = 'nd_court_judicial';

/** The office types this part answers the run plan of. */
export const ND_COURT_RUN_PLAN_TYPES = ['state-appellate-judge', 'trial-judge'] as const;

const STATE = 'ND';
/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';
/** The last year whose calendar was read: a judgeship's years up to it are the ones listed. */
const LAST_PUBLISHED_YEAR = 2026;
const DISTRICT_EVERY = 6;

const CODE = 'https://ndlegis.gov/cencode/';
const CONSTITUTION = 'https://ndlegis.gov/constit/a06.pdf';
const CALENDAR_2022 = 'https://vip.sos.nd.gov/pdfs/Portals/electioncalendar.pdf';
const CALENDAR_2024 =
  'https://www.sos.nd.gov/sites/www/files/documents/elections/electioncalendar.pdf';
const GUIDE_2026 =
  'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

function code(chapter: string, section: string, quote: string): Citation {
  return cite(`N.D.C.C. § ${section}`, `${CODE}${chapter}.pdf`, quote);
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// --- the election days and the terms ---

const PRIMARY_DAY = code(
  't16-1c11',
  '16.1-11-01',
  'On the second Tuesday in June of every general election year, a primary election must be held for the nomination of candidates for the following offices in the years of their regular election: United States senators, member of the United States house of representatives, members of the legislative assembly, elected state officials, judges of the supreme court and district court, county officers, and county commissioners.',
);
const SUPREME_TERM = cite(
  'N.D. Const. art. VI, § 7',
  CONSTITUTION,
  'The justices of the supreme court shall be chosen by the electors of the state for ten-year terms, so arranged that one justice is elected every two years.',
);
const DISTRICT_TERM = cite(
  'N.D. Const. art. VI, § 9',
  CONSTITUTION,
  'In each district, one or more judges, as provided by law, shall be chosen by the electors of the district. The term of office shall be six years, and a district judge shall hold office until his successor is duly qualified.',
);

// --- the judgeships' years, from the Secretary of State's calendars ---

type District =
  | 'northwest'
  | 'north-central'
  | 'northeast'
  | 'northeast-central'
  | 'east-central'
  | 'southeast'
  | 'south-central'
  | 'southwest';

const HEAD_2022 = 'Judicial District Judgeship Number(s)';
const HEAD_2024 = 'Judicial District Judgeship Number(s)';
const HEAD_2026 = 'Judicial District Judgeship Number 6 Year Term Unless Otherwise Noted';

/** A calendar's line naming the judgeships of one district on that year's ballot. */
function listed(year: 2022 | 2024 | 2026, line: string): Citation {
  const [url, title, head] =
    year === 2022
      ? [CALENDAR_2022, '2022 North Dakota Election Calendar, Section 5', HEAD_2022]
      : year === 2024
        ? [CALENDAR_2024, '2024 North Dakota Election Calendar, Section 5', HEAD_2024]
        : [
            GUIDE_2026,
            '2026 North Dakota Election & Candidate Filing Information, page 4',
            HEAD_2026,
          ];
  return cite(title, url, `${head} … ${line}`);
}

const L2022: Readonly<Partial<Record<District, Citation>>> = {
  'east-central': listed(2022, 'East Central 2, 3, and 4'),
  northwest: listed(2022, 'Northwest 1, 5, and 6'),
  'north-central': listed(2022, 'North Central 2 and 5'),
  northeast: listed(2022, 'Northeast 1'),
  'northeast-central': listed(2022, 'Northeast Central 1 and 3'),
  'south-central': listed(
    2022,
    'South Central 2, 5, 6, and 10 (term ends 12/31/26 for judgeships 6 and 10)',
  ),
  southeast: listed(2022, 'Southeast 2, 4, 5, 6, and 7'),
  southwest: listed(2022, 'Southwest 2 and 4'),
};
const L2024: Readonly<Partial<Record<District, Citation>>> = {
  'east-central': listed(2024, 'East Central 6 and 8 (term ends 12/31/26 for judgeship 6)'),
  'north-central': listed(2024, 'North Central 3 and 4'),
  northeast: listed(2024, 'Northeast 2, 5, and 6 (term ends 12/31/28 for judgeship 5)'),
  'south-central': listed(2024, 'South Central 3, 4, and 9 (term ends 12/31/28 for judgeship 9)'),
  southeast: listed(2024, 'Southeast 3'),
  southwest: listed(2024, 'Southwest 1 and 3'),
};
const L2026: Readonly<Partial<Record<District, Citation>>> = {
  'east-central': listed(
    2026,
    'East Central 1, 5, 6, 7, 9, 10, 11 Unexpired 4-Year Term on Numbers 10 and 11',
  ),
  northeast: listed(2026, 'Northeast 3 and 5'),
  'northeast-central': listed(
    2026,
    'Northeast Central 2, 5, 6 Unexpired 4-Year Term on Numbers 2 and 6',
  ),
  northwest: listed(2026, 'Northwest 2, 3, 4'),
  'south-central': listed(2026, 'South Central 2, 6, 7, 8, 10 Unexpired 4-Year Term on Number 2'),
  southeast: listed(2026, 'Southeast 1 Unexpired 4-Year Term on Number 1'),
};
const LINES: Readonly<Record<2022 | 2024 | 2026, Readonly<Partial<Record<District, Citation>>>>> = {
  2022: L2022,
  2024: L2024,
  2026: L2026,
};

/**
 * Each judgeship of a district (N.D. Sup. Ct. Admin. R. 7(a)): the calendar years that list it, and
 * the first year of its six-year rotation after the last of them, which the last listing gives: the
 * year of a full term, or the year an unexpired term ends ("term ends 12/31/28", "Unexpired 4-Year
 * Term" from 2026). A judgeship with no rotation is one the 2026 calendar does not list although
 * its term elected in 2020 ran to 2026 (an appointee's term, art. VI, § 13), so no year is known.
 */
type Judgeship = {
  readonly listed: readonly (2022 | 2024 | 2026)[];
  readonly next: { readonly first: number; readonly from: 2022 | 2024 | 2026 } | null;
};

function seat(listedIn: readonly (2022 | 2024 | 2026)[], first: number | null): Judgeship {
  const from = listedIn[listedIn.length - 1];
  return {
    listed: listedIn,
    next: first === null || from === undefined ? null : { first, from },
  };
}

const JUDGESHIPS: Readonly<Record<District, readonly Judgeship[]>> = {
  northwest: [
    seat([2022], 2022),
    seat([2026], 2026),
    seat([2026], 2026),
    seat([2026], 2026),
    seat([2022], 2022),
    seat([2022], 2022),
  ],
  'north-central': [
    seat([], null),
    seat([2022], 2022),
    seat([2024], 2024),
    seat([2024], 2024),
    seat([2022], 2022),
  ],
  northeast: [
    seat([2022], 2022),
    seat([2024], 2024),
    seat([2026], 2026),
    seat([], null),
    seat([2024, 2026], 2026),
    seat([2024], 2024),
  ],
  'northeast-central': [
    seat([2022], 2022),
    seat([2026], 2030),
    seat([2022], 2022),
    seat([], null),
    seat([2026], 2026),
    seat([2026], 2030),
  ],
  'east-central': [
    seat([2026], 2026),
    seat([2022], 2022),
    seat([2022], 2022),
    seat([2022], 2022),
    seat([2026], 2026),
    seat([2024, 2026], 2026),
    seat([2026], 2026),
    seat([2024], 2024),
    seat([2026], 2026),
    seat([2026], 2030),
    seat([2026], 2030),
  ],
  southeast: [
    seat([2026], 2030),
    seat([2022], 2022),
    seat([2024], 2024),
    seat([2022], 2022),
    seat([2022], 2022),
    seat([2022], 2022),
    seat([2022], 2022),
  ],
  'south-central': [
    seat([], null),
    seat([2022, 2026], 2030),
    seat([2024], 2024),
    seat([2024], 2024),
    seat([2022], 2022),
    seat([2022, 2026], 2026),
    seat([2026], 2026),
    seat([2026], 2026),
    seat([2024], 2028),
    seat([2022, 2026], 2026),
  ],
  southwest: [seat([2024], 2024), seat([2022], 2022), seat([2024], 2024), seat([2022], 2022)],
};

const KEY = /^district-judge-([a-z-]+)-(\d+)$/;

/** The template key's judicial district and judgeship, or null for a key the table lacks. */
function judgeshipOf(templateKey: string): { district: District; judgeship: Judgeship } | null {
  const match = KEY.exec(templateKey);
  if (match === null) {
    return null;
  }
  const district = match[1];
  if (district === undefined || !isDistrict(district)) {
    return null;
  }
  const judgeship = JUDGESHIPS[district][Number(match[2]) - 1];
  return judgeship === undefined ? null : { district, judgeship };
}

function isDistrict(name: string): name is District {
  return Object.hasOwn(JUDGESHIPS, name);
}

/** The calendar line of `district` in a listed year. */
function lineOf(year: number, district: District): Citation | null {
  const lines = year === 2022 || year === 2024 || year === 2026 ? LINES[year] : undefined;
  return lines?.[district] ?? null;
}

/** The citation of a district judge's general election in `year`, or null when not elected. */
function districtGeneral(office: OfficeRef, year: number): Citation | null {
  const found = judgeshipOf(office.templateKey);
  if (year <= LAST_PUBLISHED_YEAR) {
    if (found === null || !found.judgeship.listed.some((y) => y === year)) {
      return null;
    }
    return lineOf(year, found.district);
  }
  const next = found?.judgeship.next ?? null;
  const cited: KeyCycleLike | undefined =
    next === null || found === null
      ? undefined
      : {
          first: next.first,
          every: DISTRICT_EVERY,
          citation: LINES[next.from][found.district] ?? DISTRICT_TERM,
        };
  const cycle = cycleOf(office, cited);
  return cycle !== undefined && inCycle(cycle, year) ? DISTRICT_TERM : null;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ND courts: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in June (§ 16.1-11-01). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

/**
 * The no-party primary and the general: every even year for the Supreme Court, whose template
 * stagger groups give each seat's years (PIPE-expand step 10); a judgeship's own years for a
 * district judge.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  let general: Citation | null = null;
  if (office.schedule === ND_COURT_SUPREME) {
    general = SUPREME_TERM;
  } else if (office.schedule === ND_COURT_DISTRICT) {
    general = districtGeneral(office, year);
  }
  if (general === null) {
    return [];
  }
  return [
    contest(primaryDay(year), 'primary', PRIMARY_DAY),
    contest(novemberElectionDay(year), 'general', general),
  ];
}

// --- the filing tracks ---

const PETITION = code(
  't16-1c11',
  '16.1-11-06(1)',
  '1. Every candidate for United States senator, United States representative, a state office, including the office of state senator or state representative, and judges of the supreme and district courts shall present to the secretary of state, between the first date candidates may begin circulating nominating petitions according to this chapter and before four p.m. of the sixty-fourth day before any primary election, either:',
);
const SIGNERS = code(
  't16-1c11',
  '16.1-11-06(1)(b)(3)(c)',
  '(c) If the office is under the no-party designation, at least three hundred signatures.',
);
const CIRCULATION = code(
  't16-1c11',
  '16.1-11-15',
  'No nominating petition provided for in sections 16.1-11-06 and 16.1-11-11 may be circulated or signed prior to January first preceding the primary election.',
);
const WITHDRAWAL = code(
  't16-1c11',
  '16.1-11-12(3)',
  "3. A candidate whose name was placed on the ballot under this section may have the candidate's name removed from the ballot by submitting a written request to the appropriate filing officer within forty-eight hours after the filing deadline under sections 16.1-11-06 and 16.1-11-11.",
);
const WRITE_IN = code(
  't16-1c12',
  '16.1-12-02.2(1)',
  '1. An individual who intends to be a write-in candidate for president of the United States or for statewide or judicial district office at any election shall file a certificate of write-in candidacy with the secretary of state by four p.m. on the twenty-first day before the election.',
);
const CANVASS = code(
  't16-1c15',
  '16.1-15-35',
  'Not later than seventeen days next following a primary, general, or special election, the state canvassing board shall meet at the office of the secretary of state for the purpose of canvassing and ascertaining the result of the election.',
);

const FOUR_PM = '16:00';
const PETITION_DAYS_BEFORE = 64;
const WITHDRAWAL_DAYS_AFTER = 2;
const WRITE_IN_DAYS_BEFORE = 21;
const CANVASS_DAYS_AFTER = 17;
const PETITION_SIGNERS = 300;

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/**
 * The no-party nominating petition. January first, the first day to file, is New Year's Day, so
 * filing opens on the next business day (§ 1-03-05), as each published calendar prints it; the
 * sixty-fourth day before a second Tuesday in June is a Monday from April 5 to 11.
 */
function petitionTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(primary);
  const calendar = holidays(year);
  const januaryFirst: IsoDate = `${String(year)}-01-01`;
  const due = computed(
    roll(daysBefore(primary, PETITION_DAYS_BEFORE), 'next_business_day', calendar),
    PETITION,
  );
  return {
    track: 'nonpartisan',
    opensOn: computed(roll(januaryFirst, 'next_business_day', calendar), PETITION),
    closesOn: due,
    closesTime: computed(FOUR_PM, PETITION),
    petitionOpens: computed(januaryFirst, CIRCULATION),
    petitionDue: due,
    // Petition-only filing; no filing fee is required under N.D.C.C. § 16.1-11-06.
    fee: computed({ kind: 'none' }, PETITION),
    signatures: computed({ kind: 'fixed', count: PETITION_SIGNERS }, SIGNERS),
    alternatives: [],
    whereToFile: computed('Secretary of State', PETITION),
    withdrawalDeadline: computed(addDays(due.value, WITHDRAWAL_DAYS_AFTER), WITHDRAWAL),
  };
}

/** A write-in candidate's certificate for one election (§ 16.1-12-02.2(1)). */
function writeInTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  const calendar = holidays(yearOf(election));
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(
      roll(daysBefore(election, WRITE_IN_DAYS_BEFORE), 'next_business_day', calendar),
      WRITE_IN,
    ),
    closesTime: computed(FOUR_PM, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('Secretary of State', WRITE_IN),
    withdrawalDeadline: null,
  };
}

function isJudge(office: OfficeRef): boolean {
  return (
    office.trackSet === ND_COURT_JUDICIAL &&
    (ND_COURT_RUN_PLAN_TYPES as readonly string[]).includes(office.officeTypeId)
  );
}

/**
 * The primary: the petition and the write-in certificate. The general: the write-in certificate
 * only, since a no-party office has no independent nomination (§ 16.1-12-02).
 */
function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (!isJudge(office)) {
    return [];
  }
  assertServed(yearOf(c.date));
  if (c.kind === 'primary') {
    return [petitionTrack(c.date, holidays), writeInTrack(c.date, holidays)];
  }
  if (c.kind === 'general') {
    return [writeInTrack(c.date, holidays)];
  }
  return [];
}

/** The state canvassing board meets not later than the seventeenth day after (§ 16.1-15-35). */
function certificationDate(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (!isJudge(office) || (c.kind !== 'primary' && c.kind !== 'general')) {
    return null;
  }
  assertServed(yearOf(c.date));
  const day = addDays(c.date, CANVASS_DAYS_AFTER);
  return computed(roll(day, 'next_business_day', holidays(yearOf(day))), CANVASS);
}

// --- the run plans (PIPE-runplan-format) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const QUALIFICATIONS: Note = {
  quote:
    'Supreme court justices and district court judges shall be citizens of the United States and residents of this state, shall be learned in the law, and shall possess any additional qualifications prescribed by law.',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'N.D. Const. art. VI, § 10',
};
const PETITION_SUMMARY: Note = {
  quote:
    'Non-partisan candidates can be placed on the Primary ballot by way of petition only and must collect at least 300 signatures - Petition/Certificate of Nomination.',
  sourceUrl: GUIDE_2026,
  ruleCitation: 'N.D.C.C. § 16.1-11-06',
};
const AFFIDAVIT: Note = {
  quote:
    'The affidavit may be filed electronically, through the mail, or by personal delivery. However, the affidavit must be in the possession of the appropriate filing officer before four p.m. on the sixty-fourth day before the primary election.',
  sourceUrl: `${CODE}t16-1c11.pdf`,
  ruleCitation: 'N.D.C.C. § 16.1-11-10',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The no-party petition filer's plan. */
function petitionPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFICATIONS),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], PETITION_SUMMARY),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], AFFIDAVIT),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(PETITION)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The write-in candidate's plan: the certificate is the filing. */
function writeInPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFICATIONS),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(WRITE_IN)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(ND_COURT_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < VALID_FROM) {
    return null;
  }
  if (track === 'nonpartisan') {
    return petitionPlan();
  }
  if (track === 'write_in') {
    return writeInPlan();
  }
  return null;
}

export const ndCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [ND_COURT_SUPREME, ND_COURT_DISTRICT],
  trackSets: [ND_COURT_JUDICIAL],
  runPlanOfficeTypes: ND_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }, holidays) => certificationDate(office, c, holidays),
  runPlan,
};
