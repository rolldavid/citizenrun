// Maryland's statewide family part (D-950): the Governor and Lieutenant Governor, the Comptroller
// and the Attorney General, both chambers of the General Assembly, the state's seats in Congress
// and the member-elected trustees of the State Retirement and Pension System. State officers and
// the General Assembly are elected every fourth year from 1926 (Const. art. XVII, § 2); the seats
// in Congress every even year. Each principal party nominates at the statewide primary, held on
// the fourth Tuesday in June of a gubernatorial year and the fourth Tuesday in April of a
// presidential year (Election Law § 8-201), except the one-time dates of 2020 (a proclamation),
// 2022 (a court order) and 2024 (an act), each its own version. A party's candidate files a
// certificate of candidacy by 9 p.m. on the last Tuesday in February or the 95th day before the
// primary (§ 5-303(a)); a candidate of no party files a certificate and a petition by 5 p.m. on the
// first Monday in August (§ 5-703); a write-in candidate files by 5 p.m. on the seventh day before
// early voting starts (§ 5-303(c)). The pension trustees are elected under the board's own
// regulations, so their schedule gives no contest and their track set no filing.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'MD';

/** State officers and the General Assembly: the primary and general of every fourth year from 1926. */
export const MD_GUBERNATORIAL = 'md_gubernatorial';
/** The seats in Congress: the primary and general of every even year. */
export const MD_FEDERAL = 'md_federal';
/** The member-elected pension trustees: elections the board's regulations set, no contest. */
export const MD_PENSION_BOARD = 'md_pension_board';
/** A party's certificate of candidacy, the petition of a candidate of no party, and write-in. */
export const MD_PARTISAN = 'md_partisan';
/** The pension trustees file nothing under the Election Law Article. */
export const MD_PENSION_TRUSTEE = 'md_pension_trustee';

/** The principal political parties, which nominate by primary (Election Law §§ 1-101(kk), 8-202). */
export const MD_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const MD_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
] as const;

const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** Const. art. XVII, § 2: state and county elections in 1926 and every fourth year. */
const QUADRENNIAL_FIRST = 1926;
const QUADRENNIAL_EVERY = 4;
const FILING_DAYS_BEFORE_PRIMARY = 95;
const WITHDRAWAL_DAYS_AFTER_FILING = 10;
/** Early voting starts on the second Thursday before the election: 12 days before a Tuesday. */
const EARLY_VOTING_DAYS_BEFORE = 12;
const WRITE_IN_DAYS_BEFORE_EARLY_VOTING = 7;
const PETITION_SIGNATURES = 10_000;
const FILING_HOUR = '21:00';
const PETITION_HOUR = '17:00';
/** The 10-day withdrawal of § 5-502(a) as the 2020 calendar states it; the 2018 calendar gave 2 days. */
const WITHDRAWAL_RULE_FROM = '2020-01-01';
const RULES_FROM = '2018-01-01';

const LAW = (article: string, section: string) =>
  `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=${article}&section=${section}&enactments=false`;
const CHAPTER_152_OF_2023 = 'https://mgaleg.maryland.gov/2023RS/Chapters_noln/CH_152_sb0379e.pdf';
const CALENDAR_2018 =
  'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf';
const CALENDAR_2020 =
  'https://elections.maryland.gov/elections/archive/2020/2020%20Election%20Calendar.pdf';
const CALENDAR_2022 =
  'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function oneYear(year: number): { from: IsoDate; to: IsoDate } {
  return { from: `${String(year)}-01-01`, to: `${String(year)}-12-31` };
}

const GUBERNATORIAL_PRIMARY = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i)',
  LAW('gel', '8-201'),
  '(2) A primary election shall be held: (i) in the year in which the Governor is elected, on the fourth Tuesday in June; and',
  '2023-01-01',
);
const PRESIDENTIAL_PRIMARY = cite(
  'Md. Code, Election Law § 8-201(a)(2)(ii)',
  LAW('gel', '8-201'),
  '(ii) in the year in which the President of the United States is elected, on the fourth Tuesday in April.',
  '2023-01-01',
);
const GENERAL_DAY = cite(
  'Md. Const. art. XV, § 7',
  LAW('c15', '7'),
  'All general elections in this State shall be held on the Tuesday next after the first Monday in the month of November, in the year in which they shall occur.',
  '2000-01-01',
);

/** A primary date set once, by the calendar, order, proclamation or act that set it (P6 item 3). */
type OneTimePrimary = {
  readonly date: IsoDate;
  readonly citation: Citation;
  /** The primary the certificate deadline was computed from, when the date moved after it closed. */
  readonly filingBase: IsoDate | null;
};

const ONE_TIME_PRIMARIES: ReadonlyMap<number, OneTimePrimary> = new Map([
  [
    2018,
    {
      // The section then read "last Tuesday in June"; the 2018 calendar states it.
      date: '2018-06-26',
      citation: cite(
        'Md. Code, Election Law § 8-201(a)(2)(i)',
        CALENDAR_2018,
        'Primary Election - June 26, 2018',
        oneYear(2018).from,
        oneYear(2018).to,
      ),
      filingBase: null,
    },
  ],
  [
    2020,
    {
      date: '2020-06-02',
      citation: cite(
        'Proclamation of the Governor of Maryland, March 17, 2020',
        CALENDAR_2020,
        'Tuesday, March 17, 2020 Governor issues proclamation postponing presidential primary election until June 2, 2020',
        oneYear(2020).from,
        oneYear(2020).to,
      ),
      // The certificates closed on 24 January, 95 days before the primary of 28 April.
      filingBase: '2020-04-28',
    },
  ],
  [
    2022,
    {
      date: '2022-07-19',
      citation: cite(
        'Order of the Court of Appeals of Maryland, In the Matter of 2022 Legislative Districting of the State, March 15, 2022',
        CALENDAR_2022,
        'Tuesday, July 19, 2022 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Order by Court of Appeals',
        oneYear(2022).from,
        oneYear(2022).to,
      ),
      filingBase: null,
    },
  ],
  [
    2024,
    {
      date: '2024-05-14',
      citation: cite(
        'Chapter 152 of the Acts of 2023, § 2',
        CHAPTER_152_OF_2023,
        'SECTION 2. AND BE IT FURTHER ENACTED, That, notwithstanding § 8–201 of the Election Law Article, in 2024, the statewide primary election and the primary election for municipal offices in Baltimore City shall be held on the second Tuesday in May.',
        oneYear(2024).from,
        oneYear(2024).to,
      ),
      filingBase: null,
    },
  ],
]);

const GUBERNATORIAL_FILING = cite(
  'Md. Code, Election Law § 5-303(a)(1)',
  LAW('gel', '5-303'),
  '(1) in the year in which the Governor is elected, a certificate of candidacy shall be filed not later than 9 p.m. on the last Tuesday in February in the year in which the primary election will be held; and',
  RULES_FROM,
);
const OTHER_FILING = cite(
  'Md. Code, Election Law § 5-303(a)(2)',
  LAW('gel', '5-303'),
  '(2) for any other regularly scheduled election, a certificate of candidacy shall be filed not later than 9 p.m. on the 95th day before the day on which the primary election will be held.',
  RULES_FROM,
);
/** The 2022 deadline the Court of Appeals set when it moved the primary. */
const FILING_2022: Computed<IsoDate> = {
  value: '2022-04-15',
  citation: cite(
    'Order of the Court of Appeals of Maryland, In the Matter of 2022 Legislative Districting of the State, March 15, 2022',
    CALENDAR_2022,
    'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals',
    oneYear(2022).from,
    oneYear(2022).to,
  ),
};
const WITHDRAWAL = cite(
  'Md. Code, Election Law §§ 5-502(a), 1-301(b)',
  LAW('gel', '5-502'),
  '(a) Subject to § 5–402 of this title, an individual who has filed a certificate of candidacy may withdraw the candidacy by filing a certificate of withdrawal on the form prescribed by the State Board within 10 days after the filing date established under § 5–303 of this title. (b) If a computation of time would require an act to be performed on a Saturday, Sunday, or legal holiday, the act shall be performed on the next regular business day following that Saturday, Sunday, or legal holiday.',
  WITHDRAWAL_RULE_FROM,
);
const FILE_WITH_STATE_BOARD = cite(
  'Md. Code, Election Law § 5-302(b)',
  LAW('gel', '5-302'),
  '(b) The certificate of candidacy shall be filed with the State Board if the candidacy is for: (1) an office to be voted upon by the voters of the entire State; (2) the General Assembly of Maryland; (3) Representative in Congress;',
  RULES_FROM,
);
const FEES = cite(
  'Md. Code, Election Law § 5-401(b)',
  LAW('gel', '5-401'),
  '(2) Governor or Lieutenant Governor $290 each (3) Comptroller of the Treasury $290 (4) Attorney General $290 (5) United States Senator $290 (6) Representative in Congress $100 (7) Member of the General Assembly $50',
  RULES_FROM,
);
const WRITE_IN_NO_FEE = cite(
  'Md. Code, Election Law § 5-401(a)(1)',
  LAW('gel', '5-401'),
  '(a) (1) This section does not apply to a write–in candidate.',
  RULES_FROM,
);
const PETITION_CERTIFICATE = cite(
  'Md. Code, Election Law § 5-703(d)(1)',
  LAW('gel', '5-703'),
  '(d) (1) A candidate for public office who seeks nomination by petition shall file a certificate of candidacy not later than 5 p.m. on the first Monday in August in the year of the general election for the office.',
  RULES_FROM,
);
const PETITION_DUE = cite(
  'Md. Code, Election Law § 5-703(f)(1)',
  LAW('gel', '5-703'),
  '(f) (1) Except as provided in paragraph (2) of this subsection, a petition that contains the required number of signatures specified under subsection (e)(1) of this section shall be filed with the appropriate board by 5 p.m. on the first Monday in August in the year in which the general election is held.',
  RULES_FROM,
);
const PETITION_SIGNERS = cite(
  'Md. Code, Election Law § 5-703(e)(1)',
  LAW('gel', '5-703'),
  '(e) (1) A candidate who seeks nomination by petition may not have the candidate’s name placed on the general election ballot unless the candidate files with the appropriate board petitions signed by the lesser of 10,000 registered voters or 1% of the total number of registered voters who are eligible to vote for the office for which the nomination by petition is sought, except that the petitions shall be signed by at least 250 registered voters who are eligible to vote for the office.',
  RULES_FROM,
);
const WRITE_IN_DUE = cite(
  'Md. Code, Election Law §§ 5-303(c)(2), 10-301.1(c)(1)',
  LAW('gel', '5-303'),
  '(c) Except as provided in subsection (d) of this section, the certificate of candidacy for the election of a write–in candidate shall be filed by the earlier of: (1) 7 days after a total expenditure of at least $51 is made to promote the candidacy by a campaign finance entity of the candidate; or (2) 5 p.m. on the 7th day preceding the start of early voting for which the certificate is filed. (c) Each early voting center shall be open for voting as follows: (1) beginning the second Thursday before a primary or general election through the Thursday before the election;',
  RULES_FROM,
);
/** The 2020 general's early voting began on Monday 26 October; the calendar's write-in deadline. */
const WRITE_IN_2020: Computed<IsoDate> = {
  value: '2020-10-19',
  citation: cite(
    'Md. Code, Election Law § 5-303(c)',
    CALENDAR_2020,
    'Monday, October 19, 2020 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass.',
    oneYear(2020).from,
    oneYear(2020).to,
  ),
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function isGubernatorialYear(year: number): boolean {
  return (year - QUADRENNIAL_FIRST) % QUADRENNIAL_EVERY === 0;
}

/** The statewide primary of an even year: a one-time version, or the rule of § 8-201(a)(2). */
function primaryOf(year: number): Computed<IsoDate> {
  const once = ONE_TIME_PRIMARIES.get(year);
  if (once !== undefined) {
    return { value: once.date, citation: once.citation };
  }
  return isGubernatorialYear(year)
    ? { value: nthWeekdayOfMonth(year, 6, TUESDAY, 4), citation: GUBERNATORIAL_PRIMARY }
    : { value: nthWeekdayOfMonth(year, 4, TUESDAY, 4), citation: PRESIDENTIAL_PRIMARY };
}

/** Each principal party's primary, then the general, of an even year. */
function evenYearContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  return [
    ...MD_PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MD_GUBERNATORIAL:
      assertServed(year);
      return isGubernatorialYear(year) ? evenYearContests(year) : [];
    case MD_FEDERAL:
      assertServed(year);
      return evenYearContests(year);
    default:
      return [];
  }
}

/** The filing fee of § 5-401(b) for the office types of this family. */
function feeOf(office: OfficeRef): Computed<FeeRule> | null {
  const cents: Readonly<Record<string, number>> = {
    governor: 29_000,
    'statewide-executive-other': 29_000,
    'state-treasurer': 29_000,
    'attorney-general': 29_000,
    'us-senate': 29_000,
    'us-house': 10_000,
    'state-senate': 5_000,
    'state-house': 5_000,
  };
  const amount = cents[office.officeTypeId];
  return amount === undefined ? null : { value: { kind: 'fixed', cents: amount }, citation: FEES };
}

function track(kind: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

/** The certificate of candidacy's deadline for the primary of `year` (§ 5-303(a)). */
function filingDeadline(year: number): Computed<IsoDate> {
  if (year === 2022) {
    return FILING_2022;
  }
  if (isGubernatorialYear(year)) {
    return { value: nthWeekdayOfMonth(year, 2, TUESDAY, -1), citation: GUBERNATORIAL_FILING };
  }
  const base = ONE_TIME_PRIMARIES.get(year)?.filingBase ?? primaryOf(year).value;
  return { value: addDays(base, -FILING_DAYS_BEFORE_PRIMARY), citation: OTHER_FILING };
}

/** The certificate of candidacy for a principal party's primary. */
function partyPrimary(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const closesOn = filingDeadline(year);
  // 2022's withdrawal deadline was moved by the court's orders more than once; none is given.
  const withdrawal =
    year >= yearOf(WITHDRAWAL_RULE_FROM) && year !== 2022
      ? {
          value: roll(
            addDays(closesOn.value, WITHDRAWAL_DAYS_AFTER_FILING),
            'next_business_day',
            holidays(year),
          ),
          citation: WITHDRAWAL,
        }
      : null;
  return {
    ...track('party_primary', closesOn),
    closesTime: { value: FILING_HOUR, citation: closesOn.citation },
    fee: feeOf(office),
    whereToFile: { value: 'State Board of Elections', citation: FILE_WITH_STATE_BOARD },
    withdrawalDeadline: withdrawal,
  };
}

/** The certificate and petition of a candidate of no party, both due the first Monday in August. */
function independent(office: OfficeRef, year: number): TrackOut {
  const due = nthWeekdayOfMonth(year, 8, MONDAY, 1);
  return {
    ...track('independent', { value: due, citation: PETITION_CERTIFICATE }),
    closesTime: { value: PETITION_HOUR, citation: PETITION_CERTIFICATE },
    petitionDue: { value: due, citation: PETITION_DUE },
    fee: feeOf(office),
    signatures: {
      value: { kind: 'fixed', count: PETITION_SIGNATURES },
      citation: PETITION_SIGNERS,
    },
    whereToFile: { value: 'State Board of Elections', citation: FILE_WITH_STATE_BOARD },
  };
}

/** The write-in certificate: 5 p.m. on the seventh day before early voting starts. */
function writeIn(general: IsoDate): TrackOut {
  const due =
    yearOf(general) === 2020
      ? WRITE_IN_2020
      : {
          value: addDays(general, -(EARLY_VOTING_DAYS_BEFORE + WRITE_IN_DAYS_BEFORE_EARLY_VOTING)),
          citation: WRITE_IN_DUE,
        };
  return {
    ...track('write_in', due),
    closesTime: { value: PETITION_HOUR, citation: due.citation },
    fee: { value: { kind: 'none' }, citation: WRITE_IN_NO_FEE },
  };
}

/**
 * The papers of a contest: a party's certificate of candidacy for its primary; for the general,
 * the certificate and petition of a candidate of no party and the write-in certificate.
 */
function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MD_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (c.kind === 'primary') {
    return [partyPrimary(office, year, holidays)];
  }
  if (c.kind === 'general') {
    return [independent(office, year), writeIn(c.date)];
  }
  return [];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const COMMITTEE: Note = {
  quote:
    '(c) An individual may not file a certificate of candidacy or a declaration of intent under § 5–703 or § 5–703.1 of this article until the individual establishes, or causes to be established, an authorized candidate campaign committee.',
  sourceUrl: LAW('gel', '13-202'),
  ruleCitation: 'Md. Code, Election Law § 13-202(c)',
};
const DECLARATION_OF_INTENT: Note = {
  quote:
    '(c) (1) A candidate for public office who seeks nomination by petition shall file a declaration of intent to seek nomination by petition. (2) The declaration of intent shall be filed with the board at which the candidate files a certificate of candidacy under Subtitle 3 of this title. (3) The declaration of intent shall be filed as follows: (i) not later than the first Monday in July;',
  sourceUrl: LAW('gel', '5-703'),
  ruleCitation: 'Md. Code, Election Law § 5-703(c)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The run-plan template of a party's candidate and of a candidate of no party. */
function plan(kind: 'party_primary' | 'independent'): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        kind === 'independent' ? DECLARATION_OF_INTENT : null,
      ),
      // The committee comes before the certificate is filed (§ 13-202(c)).
      step('register_committee', 'always', 'closes_on', ['finance_registration'], COMMITTEE),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(MD_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent') ||
    on < RULES_FROM
  ) {
    return null;
  }
  return plan(kind);
}

export const mdStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [MD_GUBERNATORIAL, MD_FEDERAL, MD_PENSION_BOARD],
  trackSets: [MD_PARTISAN, MD_PENSION_TRUSTEE],
  runPlanOfficeTypes: [...MD_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  // The Board of State Canvassers convenes "within 30 days after each election" (§ 11-503(a)), so no
  // date is computable (D-322).
  certificationDate: () => null,
  runPlan,
};
