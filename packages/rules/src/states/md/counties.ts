// Maryland's counties family part (D-950, D-951): the contests, filing tracks, county pay and run
// plans of the county governing bodies, county executives, elected county treasurers, sheriffs,
// State's Attorneys, clerks of the circuit court and registers of wills, in the counties and, for
// the four constitutional offices, in Baltimore City. Every one of them is nominated at the party
// primary and elected at the November general of the gubernatorial year (Md. Const. art. XVII, § 2),
// except Cecil County's executive and two of its council seats, which its charter puts on the
// presidential cycle. A certificate of candidacy is filed with the local board of elections (Election
// Law § 5-302(c)(1)); a candidate not affiliated with a party is nominated by petition (§ 5-703); a
// write-in candidate files a certificate before early voting (§ 5-303(c)). Election Law § 1-301(b)
// moves a deadline that falls on a Saturday, Sunday or legal holiday to the next business day.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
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

export const MD_COUNTY_GUBERNATORIAL = 'md_county_gubernatorial';
export const MD_COUNTY_CECIL_PRESIDENTIAL = 'md_county_cecil_presidential';
export const MD_COUNTY_PARTISAN = 'md_county_partisan';

const STATE = 'MD';

const statute = (article: string, section: string): string =>
  `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=${article}&section=${section}&enactments=false`;
/** The State Board of Elections' published calendars. */
const CALENDAR_2018 =
  'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf';
const CALENDAR_2022 =
  'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf';
const CALENDAR_2024 =
  'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2018-01-01';
/** The first presidential year the Cecil County cycle is served from (its 2024 calendar). */
const FIRST_PRESIDENTIAL_YEAR = 2024;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// Contest dates.
const GENERAL_DAY = cite(
  'Md. Const. art. XVII, § 2',
  statute('c17', '2'),
  'Except for a special election that may be authorized to fill a vacancy in a County Council or a vacancy in the office of chief executive officer or County Executive, under Article XI–A, Section 3 of the Constitution, elections by qualified voters for State and county officers shall be held on the Tuesday next after the first Monday of November, in the year nineteen hundred and twenty–six, and on the same day in every fourth year thereafter.',
);
const PRESIDENTIAL_GENERAL_DAY = cite(
  'Md. Const. art. XV, § 7',
  statute('c15', '7'),
  'All general elections in this State shall be held on the Tuesday next after the first Monday in the month of November, in the year in which they shall occur.',
  `${String(FIRST_PRESIDENTIAL_YEAR)}-01-01`,
);
/** The 2018 calendar: the gubernatorial primary on the last Tuesday in June. */
const PRIMARY_DAY_2018 = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i) (2018 Gubernatorial Election Calendar)',
  CALENDAR_2018,
  'Gubernatorial Primary Election Day. Last Tuesday in June.',
  SERVED_FROM,
  '2018-12-31',
);
/** The 2022 primary, moved by the Court of Appeals for redistricting: a one-time date. */
const PRIMARY_DAY_2022 = cite(
  'Court of Appeals order (2022 Gubernatorial Election Calendar)',
  CALENDAR_2022,
  'Gubernatorial Primary Election Day. Order by Court of Appeals',
  '2022-01-01',
  '2022-12-31',
);
const PRIMARY_DAY = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i)',
  statute('gel', '8-201'),
  'A primary election shall be held: (i) in the year in which the Governor is elected, on the fourth Tuesday in June; and',
  '2023-01-01',
);
/** The 2024 presidential primary, held on May 14, 2024 as the State Board's calendar publishes it. */
const PRESIDENTIAL_PRIMARY_DAY_2024 = cite(
  'Md. Code, Election Law § 8-201(a)(2)(ii) (2024 Presidential Election Calendar)',
  CALENDAR_2024,
  'Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day.',
  '2024-01-01',
  '2024-12-31',
);
const PRESIDENTIAL_PRIMARY_DAY = cite(
  'Md. Code, Election Law § 8-201(a)(2)(ii)',
  statute('gel', '8-201'),
  '(ii) in the year in which the President of the United States is elected, on the fourth Tuesday in April.',
  '2025-01-01',
);

// The certificate of candidacy.
const CERTIFICATE_GUBERNATORIAL = cite(
  'Md. Code, Election Law § 5-303(a)(1)',
  statute('gel', '5-303'),
  'in the year in which the Governor is elected, a certificate of candidacy shall be filed not later than 9 p.m. on the last Tuesday in February in the year in which the primary election will be held; and',
);
const CERTIFICATE_OTHER = cite(
  'Md. Code, Election Law § 5-303(a)(2)',
  statute('gel', '5-303'),
  'for any other regularly scheduled election, a certificate of candidacy shall be filed not later than 9 p.m. on the 95th day before the day on which the primary election will be held.',
  `${String(FIRST_PRESIDENTIAL_YEAR)}-01-01`,
);
const CERTIFICATE_2022 = cite(
  'Court of Appeals order (2022 Gubernatorial Election Calendar)',
  CALENDAR_2022,
  'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals',
  '2022-01-01',
  '2022-12-31',
);
const WITHDRAWAL_2022 = cite(
  'Court of Appeals order (2022 Gubernatorial Election Calendar)',
  CALENDAR_2022,
  'Monday, April 18, 2022 COB Withdrawal of Candidacy Deadline to withdraw candidacy. Order by Court of Appeals',
  '2022-01-01',
  '2022-12-31',
);
/**
 * Ten days after the filing deadline. The 2018 calendar printed two days, so the ten days are applied
 * from 2020, the first published calendar that states them.
 */
const WITHDRAWAL = cite(
  'Md. Code, Election Law § 5-502(a)',
  statute('gel', '5-502'),
  'Subject to § 5–402 of this title, an individual who has filed a certificate of candidacy may withdraw the candidacy by filing a certificate of withdrawal on the form prescribed by the State Board within 10 days after the filing date established under § 5–303 of this title.',
  '2020-01-01',
);
const WITHDRAWAL_DAYS = 10;
const NEXT_BUSINESS_DAY = cite(
  'Md. Code, Election Law § 1-301(b)',
  statute('gel', '1-301'),
  'If a computation of time would require an act to be performed on a Saturday, Sunday, or legal holiday, the act shall be performed on the next regular business day following that Saturday, Sunday, or legal holiday.',
);
const WHERE_TO_FILE = cite(
  'Md. Code, Election Law § 5-302(c)(1)',
  statute('gel', '5-302'),
  'If the candidacy is for an office other than an office described in subsection (b) of this section, the certificate of candidacy shall be filed with the local board of the applicable county.',
);
const FEE = cite(
  'Md. Code, Election Law § 5-401(b)(12)',
  statute('gel', '5-401'),
  '(12) any other public office $25',
);
const BALTIMORE_CITY_FEE = cite(
  'Md. Code, Election Law § 5-401(b)(11)',
  statute('gel', '5-401'),
  '(11) offices of the City of Baltimore, not specified in items (8), (9), and (10) of this subsection, that are voted on by the voters of the entire City of Baltimore … $150',
);
const WRITE_IN_NO_FEE = cite(
  'Md. Code, Election Law § 5-401(a)(1)',
  statute('gel', '5-401'),
  'This section does not apply to a write–in candidate.',
);
const COUNTY_FEE_CENTS = 2500;
const BALTIMORE_CITY_FEE_CENTS = 15_000;
/** Baltimore City's citywide county-level offices (§ 5-401(b)(11)). */
const BALTIMORE_CITY_PREFIX = 'baltimore-city-';

// Nomination by petition.
const PETITION_CERTIFICATE = cite(
  'Md. Code, Election Law § 5-703(d)(1)',
  statute('gel', '5-703'),
  'A candidate for public office who seeks nomination by petition shall file a certificate of candidacy not later than 5 p.m. on the first Monday in August in the year of the general election for the office.',
);
const PETITION_DUE = cite(
  'Md. Code, Election Law § 5-703(f)(1)',
  statute('gel', '5-703'),
  'Except as provided in paragraph (2) of this subsection, a petition that contains the required number of signatures specified under subsection (e)(1) of this section shall be filed with the appropriate board by 5 p.m. on the first Monday in August in the year in which the general election is held.',
);
const PETITION_SIGNATURES = cite(
  'Md. Code, Election Law § 5-703(e)(1)',
  statute('gel', '5-703'),
  'A candidate who seeks nomination by petition may not have the candidate’s name placed on the general election ballot unless the candidate files with the appropriate board petitions signed by the lesser of 10,000 registered voters or 1% of the total number of registered voters who are eligible to vote for the office for which the nomination by petition is sought, except that the petitions shall be signed by at least 250 registered voters who are eligible to vote for the office.',
);
/** The stated number of "the lesser of" rule (PIPE-rules-api). */
const PETITION_SIGNATURE_COUNT = 10_000;

// The write-in candidate's certificate.
const WRITE_IN = cite(
  'Md. Code, Election Law § 5-303(c)(2); § 10-301.1(c)(1)',
  statute('gel', '5-303'),
  'the certificate of candidacy for the election of a write–in candidate shall be filed by the earlier of: (1) 7 days after a total expenditure of at least $51 is made to promote the candidacy by a campaign finance entity of the candidate; or (2) 5 p.m. on the 7th day preceding the start of early voting for which the certificate is filed.',
);
/** Early voting begins on the second Thursday before the general (12 days), and the certificate is due 7 days earlier. */
const WRITE_IN_DAYS_BEFORE_GENERAL = 12 + 7;

/** The principal parties whose primary ballots carry the county offices. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`md counties: no rules for ${String(year)}`);
  }
}

function assertSchedule(id: string): void {
  if (id !== MD_COUNTY_GUBERNATORIAL && id !== MD_COUNTY_CECIL_PRESIDENTIAL) {
    throw new RangeError(`md counties: unknown schedule ${id}`);
  }
}

function assertTrackSet(id: string): void {
  if (id !== MD_COUNTY_PARTISAN) {
    throw new RangeError(`md counties: unknown track set ${id}`);
  }
}

const isGubernatorialYear = (year: number): boolean => (year - 1926) % 4 === 0;
const isPresidentialYear = (year: number): boolean => year % 4 === 0;

/** The gubernatorial primary of `year` with its citation. */
function gubernatorialPrimary(year: number): Computed<IsoDate> {
  if (year === 2018) {
    return computed(nthWeekdayOfMonth(year, 6, TUESDAY, -1), PRIMARY_DAY_2018);
  }
  if (year === 2022) {
    return computed('2022-07-19', PRIMARY_DAY_2022);
  }
  return computed(nthWeekdayOfMonth(year, 6, TUESDAY, 4), PRIMARY_DAY);
}

/** The presidential primary of `year` with its citation. */
function presidentialPrimary(year: number): Computed<IsoDate> {
  if (year === 2024) {
    return computed('2024-05-14', PRESIDENTIAL_PRIMARY_DAY_2024);
  }
  return computed(nthWeekdayOfMonth(year, 4, TUESDAY, 4), PRESIDENTIAL_PRIMARY_DAY);
}

function electedYear(
  primary: Computed<IsoDate>,
  general: IsoDate,
  generalCitation: Citation,
): ContestOut[] {
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: general,
      kind: 'general',
      party: null,
      dateCitation: generalCitation,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertSchedule(office.schedule);
  if (office.schedule === MD_COUNTY_GUBERNATORIAL) {
    return isGubernatorialYear(year)
      ? electedYear(gubernatorialPrimary(year), novemberElectionDay(year), GENERAL_DAY)
      : [];
  }
  // Cecil County's presidential cycle is served from the 2024 calendar on.
  if (!isPresidentialYear(year) || year < FIRST_PRESIDENTIAL_YEAR) {
    return [];
  }
  return electedYear(
    presidentialPrimary(year),
    novemberElectionDay(year),
    PRESIDENTIAL_GENERAL_DAY,
  );
}

function fee(office: OfficeRef): Computed<FeeRule> {
  if (office.templateKey.startsWith(BALTIMORE_CITY_PREFIX)) {
    return computed(
      { kind: 'fixed', cents: BALTIMORE_CITY_FEE_CENTS } as const,
      BALTIMORE_CITY_FEE,
    );
  }
  return computed({ kind: 'fixed', cents: COUNTY_FEE_CENTS } as const, FEE);
}

const NINE_PM = '21:00';
const FIVE_PM = '17:00';

/** The certificate of candidacy's deadline for a primary on `primaryDate`. */
function certificateDeadline(
  office: OfficeRef,
  primaryDate: IsoDate,
): { readonly date: IsoDate; readonly citation: Citation } {
  const year = Number(primaryDate.slice(0, 4));
  if (office.schedule === MD_COUNTY_CECIL_PRESIDENTIAL) {
    return { date: daysBefore(primaryDate, 95), citation: CERTIFICATE_OTHER };
  }
  if (year === 2022) {
    return { date: '2022-04-15', citation: CERTIFICATE_2022 };
  }
  return { date: nthWeekdayOfMonth(year, 2, TUESDAY, -1), citation: CERTIFICATE_GUBERNATORIAL };
}

function withdrawal(closesOn: IsoDate, holidays: StateHolidays): Computed<IsoDate> | null {
  if (closesOn.startsWith('2022-')) {
    return computed('2022-04-18', WITHDRAWAL_2022);
  }
  if (closesOn < WITHDRAWAL.validFrom) {
    return null;
  }
  const unrolled = addDays(closesOn, WITHDRAWAL_DAYS);
  const rolled = roll(unrolled, 'next_business_day', holidays(Number(unrolled.slice(0, 4))));
  return computed(rolled, rolled === unrolled ? WITHDRAWAL : NEXT_BUSINESS_DAY);
}

/** The certificate of candidacy for the party primary, filed with the local board by 9 p.m. */
function partyPrimaryTrack(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const deadline = certificateDeadline(office, primary);
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: computed(deadline.date, deadline.citation),
    closesTime: computed(NINE_PM, deadline.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(office),
    signatures: computed({ kind: 'none' } as const, deadline.citation),
    alternatives: [],
    whereToFile: computed('the local board of elections of the county', WHERE_TO_FILE),
    withdrawalDeadline: withdrawal(deadline.date, holidays),
  };
}

/** The first Monday in August of the general's year: the petition and its certificate (§ 5-703). */
function independentTrack(office: OfficeRef, general: IsoDate): TrackOut {
  const due = nthWeekdayOfMonth(Number(general.slice(0, 4)), 8, MONDAY, 1);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(due, PETITION_CERTIFICATE),
    closesTime: computed(FIVE_PM, PETITION_CERTIFICATE),
    petitionOpens: null,
    petitionDue: computed(due, PETITION_DUE),
    fee: fee(office),
    signatures: computed(
      { kind: 'fixed', count: PETITION_SIGNATURE_COUNT } as const,
      PETITION_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed('the local board of elections of the county', WHERE_TO_FILE),
    withdrawalDeadline: null,
  };
}

/**
 * The write-in candidate's certificate, due at 5 p.m. on the seventh day before early voting begins
 * on the second Thursday before the general: a Thursday from October 14 to 20, on which no legal
 * holiday falls. The State Board's calendars publish it for the general only.
 */
function writeInTrack(general: IsoDate): TrackOut {
  const due = daysBefore(general, WRITE_IN_DAYS_BEFORE_GENERAL);
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(due, WRITE_IN),
    closesTime: computed(FIVE_PM, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' } as const, WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' } as const, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the local board of elections of the county', WHERE_TO_FILE),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertTrackSet(office.trackSet);
  assertSchedule(office.schedule);
  assertServed(Number(contest.date.slice(0, 4)));
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, contest.date, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, contest.date), writeInTrack(contest.date)];
  }
  return [];
}

// County pay (D-317). Courts and Judicial Proceedings §§ 2-314 to 2-337 set each county's sheriff's
// salary; a stated amount is given for the counties and years whose section states one, and null
// where the section sets the salary by reference to another office's pay or leaves it to the county.
type PayYears = { readonly from: number; readonly to: number | null; readonly dollars: number };
type SheriffPay = { readonly years: readonly PayYears[]; readonly citation: Citation };

const SHERIFF_KEY = 'county-sheriff';

const SHERIFF_PAY: ReadonlyMap<string, SheriffPay> = new Map([
  [
    '24005',
    {
      years: [
        { from: 2024, to: 2025, dollars: 90_000 },
        { from: 2026, to: 2026, dollars: 138_000 },
        { from: 2027, to: 2027, dollars: 143_000 },
        { from: 2028, to: 2028, dollars: 150_000 },
        { from: 2029, to: 2029, dollars: 157_500 },
      ],
      citation: cite(
        'Md. Code, Courts and Judicial Proceedings § 2-317(b)',
        statute('gcj', '2-317'),
        'The Sheriff of Baltimore County shall receive an annual salary: (1) Of $90,000 for calendar years 2024 and 2025; (2) Of $138,000 for calendar year 2026; (3) Of $143,000 for calendar year 2027; (4) Of $150,000 for calendar year 2028; (5) Of $157,500 for calendar year 2029; and',
      ),
    },
  ],
  [
    '24013',
    {
      years: [
        { from: 2024, to: 2025, dollars: 140_000 },
        { from: 2026, to: 2026, dollars: 191_078.1 },
        { from: 2027, to: null, dollars: 212_309 },
      ],
      citation: cite(
        'Md. Code, Courts and Judicial Proceedings § 2-320(b)',
        statute('gcj', '2-320'),
        '(1) The Sheriff of Carroll County shall receive an annual salary of $140,000 beginning December 5, 2023. (2) Beginning in 2026, the salary for the Sheriff shall be $191,078.10. (3) Beginning in 2027, the salary for the Sheriff shall be $212,309.',
      ),
    },
  ],
  [
    '24021',
    {
      years: [{ from: FIRST_SERVED_YEAR, to: null, dollars: 125_000 }],
      citation: cite(
        'Md. Code, Courts and Judicial Proceedings § 2-324(b)',
        statute('gcj', '2-324'),
        'The Sheriff of Frederick County shall receive an annual salary of $125,000.',
      ),
    },
  ],
  [
    '24027',
    {
      years: [
        { from: 2027, to: 2027, dollars: 220_601 },
        { from: 2028, to: 2028, dollars: 227_230 },
        { from: 2029, to: 2029, dollars: 234_079 },
        { from: 2030, to: null, dollars: 241_149 },
      ],
      citation: cite(
        'Md. Code, Courts and Judicial Proceedings § 2-327(b)',
        statute('gcj', '2-327'),
        '(2) An annual salary of $220,601 for calendar year 2027; (3) An annual salary of $227,230 for calendar year 2028; (4) An annual salary of $234,079 for calendar year 2029; and (5) An annual salary of $241,149 for calendar year 2030 and each subsequent calendar year.',
      ),
    },
  ],
]);

/** The sheriff's salary the statute states for a county and year, in cents, or null. */
export function mdSheriffPay(
  countyGeoid: string,
  year: number,
): { readonly cents: number; readonly citation: Citation } | null {
  const pay = SHERIFF_PAY.get(countyGeoid);
  const row = pay?.years.find((y) => y.from <= year && (y.to === null || year <= y.to));
  if (pay === undefined || row === undefined) {
    return null;
  }
  return { cents: Math.round(row.dollars * 100), citation: pay.citation };
}

function countyPay(
  office: OfficeRef,
  year: number,
): ReturnType<NonNullable<StateRulesPart['countyPay']>> {
  if (office.templateKey !== SHERIFF_KEY || office.countyGeoid === null) {
    return null;
  }
  const pay = mdSheriffPay(office.countyGeoid, year);
  return pay === null
    ? null
    : computed({ amountCents: pay.cents, period: 'year' as const }, pay.citation);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds. A petition candidate files the petition with the certificate, both due on the first Monday
// in August, so the generic petition_due anchor holds. No section read dates the campaign finance
// entity's registration, so the plan has no register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PARTY_NOMINATION = cite(
  'Md. Code, Election Law § 8-202(a)(1)(i)',
  statute('gel', '8-202'),
  'A principal political party, as determined by the statement of registration issued by the State Board: (1) shall use the primary election to: (i) nominate its candidates for public office; and',
);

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

const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? note(PARTY_NOMINATION) : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'independent' ? note(PETITION_DUE) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(FEE)),
      step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const MD_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'county-treasurer',
  'sheriff',
  'district-attorney',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(MD_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const mdCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [MD_COUNTY_GUBERNATORIAL, MD_COUNTY_CECIL_PRESIDENTIAL],
  trackSets: [MD_COUNTY_PARTISAN],
  runPlanOfficeTypes: MD_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The local boards of canvassers certify once the vote count is verified (Election Law § 11-308),
  // on no date a section fixes (D-322).
  certificationDate: () => null,
  runPlan,
  countyPay: ({ office, year }) => countyPay(office, year),
};
