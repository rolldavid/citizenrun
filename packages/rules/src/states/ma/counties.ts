// Massachusetts's counties family part (D-950, D-951): the contests, filing tracks and run plans of
// the offices of the five county governments, elected at the biennial state election (M.G.L. c. 54,
// s. 62). A party candidate is nominated at the state primary on nomination papers submitted to the
// local registrars on the twenty-eighth day before the last Tuesday in May and filed with the state
// secretary on that Tuesday (c. 53, ss. 46 and 48); an unenrolled candidate files the same papers on
// the same days (c. 53, ss. 6, 7 and 10). Either may withdraw until 5 p.m. on the Friday after (c. 53,
// s. 13; c. 55B, s. 5). Barnstable County's assembly delegates are elected without
// party on papers filed with the regional clerk (the county's charter, s. 8-3).
//
// One schedule, ma_county_state, gives every even year's state primary and state election; each
// office's stagger groups (c. 54, ss. 157, 158 and 160) choose its years.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { maStateCountyCertification } from '../statutory-certification.ts';
import {
  TUESDAY,
  addDays,
  firstWeekdayOnOrAfter,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

export const MA_COUNTY_STATE = 'ma_county_state';
export const MA_COUNTY_PARTY = 'ma_county_party';
export const MA_COUNTY_ASSEMBLY = 'ma_county_assembly';

const STATE = 'MA';
const GENERAL_LAWS = 'https://malegislature.gov/Laws/GeneralLaws/PartI';
const GUIDE_2022 =
  'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-22.pdf';
const GUIDE_2026 =
  'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf';
const BOSTON_CALL_2024 =
  'https://www.boston.gov/sites/default/files/file/2024/08/ELEC%20WARRANT%2009-03-2024%20-%20ENGLISH.pdf';
const ACTS_2025_C34 = 'https://malegislature.gov/Laws/SessionLaws/Acts/2025/Chapter34';
const CHARTER =
  'https://www.capecod.gov/wp-content/uploads/2022/06/Current-Home-Rule-Charter-2010.pdf';

/** The first year the part serves: the earliest published guide its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

function section(title: string, chapter: string, number: string): string {
  return `${GENERAL_LAWS}/Title${title}/Chapter${chapter}/Section${number}`;
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = VALID_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days.
const STATE_ELECTION_DAY = cite(
  'M.G.L. c. 54, § 62',
  section('VIII', '54', '62'),
  'The biennial state election for the choice of the officers to be elected pursuant to sections one hundred and fifty to one hundred and sixty-two, inclusive, shall be held on the Tuesday next after the first Monday in November in every even-numbered year.',
);
const PRIMARY_RULE = cite(
  'M.G.L. c. 53, § 28',
  section('VIII', '53', '28'),
  'State primaries shall be held on the seventh Tuesday preceding biennial state elections',
);

/**
 * The state primary: the seventh Tuesday before the state election (c. 53, s. 28), except in a year
 * a one-time act or the year's own notice sets another day. 2022's day is the Secretary of the
 * Commonwealth's guide for that year; 2024's is the City of Boston's election call for the
 * primaries, its election authority's notice; 2026's is St. 2025, c. 34, s. 1.
 */
const PRIMARY_DAYS: readonly Versioned<{
  readonly date: IsoDate | null;
  readonly citation: Citation;
}>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2022-12-31',
    rule: {
      date: '2022-09-06',
      citation: cite(
        "M.G.L. c. 53, § 28, as the Secretary of the Commonwealth's 2022 guide states the day",
        GUIDE_2022,
        'The state primaries will be held on Tuesday, September 6, 2022 .',
        '2022-01-01',
        '2022-12-31',
      ),
    },
  },
  {
    validFrom: '2024-01-01',
    validTo: '2024-12-31',
    rule: {
      date: '2024-09-03',
      citation: cite(
        "M.G.L. c. 53, § 28, as the City of Boston's election call for the 2024 state primaries states the day",
        BOSTON_CALL_2024,
        'TUESDAY THE 3RD DAY OF SEPTEMBER 2024',
        '2024-01-01',
        '2024-12-31',
      ),
    },
  },
  {
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    rule: {
      date: '2026-09-01',
      citation: cite(
        'St. 2025, c. 34, § 1',
        ACTS_2025_C34,
        'Notwithstanding section 28 of chapter 53 of the General Laws or any other general or special law to the contrary, the state primary in 2026 shall be held on Tuesday, September 1, 2026.',
        '2026-01-01',
        '2026-12-31',
      ),
    },
  },
  { validFrom: '2028-01-01', validTo: null, rule: { date: null, citation: PRIMARY_RULE } },
];

/**
 * The parties that hold the state primary, as each published guide names them; a year with no
 * guide read takes the last earlier guide's parties.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'republican']],
  [2026, ['democratic', 'republican']],
]);

function partiesOf(year: number): readonly string[] {
  const guideYears = [...PRIMARY_PARTIES.keys()].sort((a, b) => a - b);
  const guide = guideYears.filter((y) => y <= year).at(-1) ?? guideYears[0];
  return guide === undefined ? [] : (PRIMARY_PARTIES.get(guide) ?? []);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ma counties: no rules for ${String(year)}`);
  }
}

function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  const general = novemberElectionDay(year);
  const version = selectVersion(PRIMARY_DAYS, general);
  return { date: version.date ?? addDays(general, -49), citation: version.citation };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== MA_COUNTY_STATE) {
    throw new RangeError(`ma counties: unknown schedule ${office.schedule}`);
  }
  if (year % 2 !== 0) {
    return [];
  }
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: STATE_ELECTION_DAY,
    electsOutright: false,
  };
  if (office.partisan !== true) {
    return [general];
  }
  const primary = primaryOf(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary.date,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    general,
  ];
}

// The nomination papers of county offices.
const FILE_WITH_SECRETARY = cite(
  'M.G.L. c. 53, § 48',
  section('VIII', '53', '48'),
  'All certificates of nomination and nomination papers of candidates for the office of state representative, state senator, executive council, or county office shall be filed with the state secretary on or before the last Tuesday in May of the year in which a state election is to be held.',
);
const FILE_UNENROLLED = cite(
  'M.G.L. c. 53, § 10',
  section('VIII', '53', '10'),
  'All certificates of nomination and nomination papers of candidates for the office of state representative, state senator, executive council, or county office shall be filed with the state secretary on or before the last Tuesday in May of the year in which a state election is to be held.',
);
const FIVE_PM = cite(
  'M.G.L. c. 53, § 10',
  section('VIII', '53', '10'),
  "Certificates of nomination and nomination papers shall be filed before five o'clock in the afternoon of the last day fixed therefor.",
);
const SUBMIT_PRIMARY_PAPERS = cite(
  'M.G.L. c. 53, § 46',
  section('VIII', '53', '46'),
  "Every nomination paper of a candidate for state office shall be submitted on or before five o'clock post meridian of the twenty-eighth day preceding the day on which it must be filed with the state secretary to the registrars of the city or town in which the signers appear to be voters;",
);
const SUBMIT_PAPERS = cite(
  'M.G.L. c. 53, § 7',
  section('VIII', '53', '7'),
  "Every nomination paper of a candidate for a state office shall be submitted to the registrars of the city or town where the signers appear to be voters on or before five o'clock post meridian of the twenty-eighth day preceding the day on which it must be filed with the state secretary;",
);
const NO_FEE = cite(
  "The Secretary of the Commonwealth's 2026 guide",
  GUIDE_2026,
  'There are no filing fees to qualify for the ballot in Massachusetts.',
);
const PRIMARY_SIGNATURES = cite(
  'M.G.L. c. 53, § 44',
  section('VIII', '53', '44'),
  'Such papers for all other offices to be filled at a state election shall be signed by a number of voters as follows: for representative in congress, two thousand voters; for councillor, district attorney, clerk of courts, register of probate, register of deeds, county commissioner, sheriff and county treasurer, one thousand voters, except that in Barnstable, Berkshire, Franklin, and Hampshire counties such papers for nomination to the office of clerk of courts, register of probate, register of deeds, county commissioner, sheriff and county treasurer shall be signed by five hundred voters;',
);
const PRIMARY_SIGNATURES_ISLANDS = cite(
  'M.G.L. c. 53, § 44',
  section('VIII', '53', '44'),
  'In Dukes and Nantucket counties such papers for nomination to all offices within the county to be filled at any state election shall be signed by twenty-five voters.',
);
const PAPER_SIGNATURES = cite(
  'M.G.L. c. 53, § 6',
  section('VIII', '53', '6'),
  'for councillor, district attorney, clerk of courts, register of probate, register of deeds, county commissioner, sheriff, and county treasurer, one thousand, except for clerk of courts, register of probate, register of deeds, county commissioner, sheriff, and county treasurer, in Barnstable, Berkshire, Franklin, and Hampshire counties, five hundred, and for any such offices in Dukes and Nantucket counties, twenty-five.',
);
// Section 13 allows a withdrawal "within the time prescribed by section eleven for filing
// objections", which section 11 leaves to chapter 55B; its section 5 gives seventy-two hours from
// 5 p.m. of the filing day.
const WITHDRAWAL = cite(
  'M.G.L. c. 55B, § 5',
  section('VIII', '55B', '5'),
  "Objections to certificates of nomination and nomination papers for candidates at a presidential primary, state primary, or state election shall be filed with the state secretary within seventy-two hours succeeding five o'clock post meridian of the last day fixed for filing nomination papers.",
);
const UNENROLLED_CERTIFICATE = cite(
  'M.G.L. c. 53, § 6',
  section('VIII', '53', '6'),
  'unless a certificate from the registrars of voters of the city or town wherein such person is a registered voter, certifying that he is not enrolled as a member of any political party, is filed with the state secretary or city or town clerk on or before the last day provided in section ten for filing nomination papers.',
);

// Barnstable County's assembly delegates (the county's charter, s. 8-3).
const ASSEMBLY_FILING = cite(
  'Barnstable County Home Rule Charter § 8-3',
  CHARTER,
  'Nomination papers shall be filed by the candidate with the regional clerk on or before the eleventh Tuesday preceding the day of election.',
);
const ASSEMBLY_SUBMIT = cite(
  'Barnstable County Home Rule Charter § 8-3',
  CHARTER,
  'Every nomination paper for a candidate for assembly delegate shall be submitted to the registrars of voters of the municipality where the signers appear to be voters on or before five o’clock post meridian on the twenty-eighth day preceding the day on which it must be filed with the regional clerk.',
);
const ASSEMBLY_SIGNATURES = cite(
  'Barnstable County Home Rule Charter § 8-3',
  CHARTER,
  'Candidates for the office of assembly of delegates shall be by nomination papers signed in the aggregate by at least twenty voters of the municipality from which election is sought.',
);

/** The counties whose offices other than district attorney take 500 signatures (c. 53, ss. 6, 44). */
const FIVE_HUNDRED = new Set(['25001', '25003', '25011', '25015']);
/** Dukes and Nantucket counties: 25 signatures. */
const TWENTY_FIVE = new Set(['25007', '25019']);

function signatures(
  office: OfficeRef,
  kind: 'party_primary' | 'independent',
): Computed<SignatureRule> {
  const county = office.countyGeoid ?? '';
  const fixed = (count: number, citation: Citation) =>
    computed<SignatureRule>({ kind: 'fixed', count }, citation);
  const general = kind === 'party_primary' ? PRIMARY_SIGNATURES : PAPER_SIGNATURES;
  if (office.officeTypeId !== 'district-attorney' && TWENTY_FIVE.has(county)) {
    return fixed(25, kind === 'party_primary' ? PRIMARY_SIGNATURES_ISLANDS : PAPER_SIGNATURES);
  }
  if (office.officeTypeId !== 'district-attorney' && FIVE_HUNDRED.has(county)) {
    return fixed(500, general);
  }
  return fixed(1000, general);
}

/** The last Tuesday in May (c. 53, ss. 10 and 48), moved past a Sunday or holiday (c. 4, s. 9). */
function lastTuesdayOfMay(year: number, holidays: StateHolidays): IsoDate {
  const tuesday = firstWeekdayOnOrAfter(`${String(year)}-05-25`, TUESDAY);
  return roll(tuesday, 'next_business_day', holidays(year));
}

function track(
  fields: Pick<
    TrackOut,
    'track' | 'closesOn' | 'closesTime' | 'petitionDue' | 'fee' | 'signatures' | 'whereToFile'
  >,
): TrackOut {
  return {
    ...fields,
    opensOn: null,
    petitionOpens: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

function papersTrack(
  kind: 'party_primary' | 'independent',
  office: OfficeRef,
  year: number,
  holidays: StateHolidays,
): TrackOut {
  const closes = lastTuesdayOfMay(year, holidays);
  const due = roll(addDays(closes, -28), 'next_business_day', holidays(year));
  const filed = kind === 'party_primary' ? FILE_WITH_SECRETARY : FILE_UNENROLLED;
  const papers = track({
    track: kind,
    closesOn: computed(closes, filed),
    closesTime: computed('17:00', FIVE_PM),
    petitionDue: computed(due, kind === 'party_primary' ? SUBMIT_PRIMARY_PAPERS : SUBMIT_PAPERS),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: signatures(office, kind),
    whereToFile: computed(
      'the Secretary of the Commonwealth',
      kind === 'party_primary' ? FILE_WITH_SECRETARY : UNENROLLED_CERTIFICATE,
    ),
  });
  // Seventy-two hours from 5 p.m. of the filing Tuesday: the Friday after, which no legal holiday
  // reaches (28 May to 3 June).
  return { ...papers, withdrawalDeadline: computed(addDays(closes, 3), WITHDRAWAL) };
}

function assemblyTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const closes = roll(addDays(contest.date, -77), 'next_business_day', holidays(year));
  const due = roll(addDays(closes, -28), 'next_business_day', holidays(year));
  return track({
    track: 'nonpartisan',
    closesOn: computed(closes, ASSEMBLY_FILING),
    // The charter states no hour for the filing itself.
    closesTime: null,
    petitionDue: computed(due, ASSEMBLY_SUBMIT),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed<SignatureRule>({ kind: 'fixed', count: 20 }, ASSEMBLY_SIGNATURES),
    whereToFile: computed('the regional clerk', ASSEMBLY_FILING),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MA_COUNTY_PARTY && office.trackSet !== MA_COUNTY_ASSEMBLY) {
    throw new RangeError(`ma counties: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (office.trackSet === MA_COUNTY_ASSEMBLY) {
    return contest.kind === 'general' ? [assemblyTrack(contest, holidays)] : [];
  }
  if (contest.kind === 'primary') {
    return [papersTrack('party_primary', office, year, holidays)];
  }
  if (contest.kind === 'general') {
    return [papersTrack('independent', office, year, holidays)];
  }
  return [];
}

// County pay (D-317): the General Laws fix the sheriffs' salaries county by county (c. 37, s. 17);
// the commissioners' salaries of c. 34, s. 5 are raised only where a county accepted s. 5A, which
// OfficeRef does not carry, and the other officers' salaries are each county's.
const SHERIFF_PAY = cite(
  'M.G.L. c. 37, § 17',
  section('VI', '37', '17'),
  'The sheriffs of the counties of Barnstable, Bristol, Norfolk, Plymouth and Suffolk and of the former counties of Berkshire, Essex, Franklin, Hampden, Hampshire, Middlesex and Worcester shall each receive a salary of $191,000. The sheriff of the county of Dukes shall receive a salary of $150,527. The sheriff of the county of Nantucket shall receive a salary of $120,846.',
  '2026-01-01',
);
/** The sheriffs' salaries in dollars, by county GEOID (c. 37, s. 17), as the section reads today. */
const SHERIFF_SALARIES: ReadonlyMap<string, number> = new Map([
  ...[
    '25001',
    '25005',
    '25021',
    '25023',
    '25025',
    '25003',
    '25009',
    '25011',
    '25013',
    '25015',
    '25017',
    '25027',
  ].map((geoid): [string, number] => [geoid, 191_000]),
  ['25007', 150_527],
  ['25019', 120_846],
]);
/** The first year the salaries of the section as read are given for. */
const SHERIFF_PAY_FROM = 2026;

function countyPay(
  office: OfficeRef,
  year: number,
): Computed<{ amountCents: number; period: 'year' | 'month' }> | null {
  if (office.officeTypeId !== 'sheriff' || office.countyGeoid === null || year < SHERIFF_PAY_FROM) {
    return null;
  }
  const dollars = SHERIFF_SALARIES.get(office.countyGeoid);
  return dollars === undefined
    ? null
    : computed({ amountCents: dollars * 100, period: 'year' as const }, SHERIFF_PAY);
}

// The run plan (PIPE-runplan-format): the generic steps in the generic order, each with its
// generic `when`, anchor and form kinds. No campaign finance registration step: its section was not
// read (no `register_committee`).
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const ENROLLED = note(
  cite(
    'M.G.L. c. 53, § 48',
    section('VIII', '53', '48'),
    'certifying that he has been enrolled as a member of the political party whose nomination he seeks throughout the ninety days prior to the last day herein provided for filing nomination papers with the state secretary, is filed with the state secretary on or before such filing deadline.',
  ),
);
const NON_PARTISAN = note(
  cite(
    'Barnstable County Home Rule Charter § 8-3',
    CHARTER,
    'Elections for the office of assembly of delegates shall be non partisan and the names of candidates shall not appear on the ballot at the state primary election.',
  ),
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

function runPlanFor(filer: 'party_primary' | 'independent' | 'nonpartisan'): RunPlanTemplate {
  const submit =
    filer === 'party_primary'
      ? SUBMIT_PRIMARY_PAPERS
      : filer === 'independent'
        ? SUBMIT_PAPERS
        : ASSEMBLY_SUBMIT;
  const filed =
    filer === 'party_primary'
      ? FILE_WITH_SECRETARY
      : filer === 'independent'
        ? FILE_UNENROLLED
        : ASSEMBLY_FILING;
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step(
        'check_eligibility',
        'always',
        null,
        [],
        filer === 'independent'
          ? note(UNENROLLED_CERTIFICATE)
          : filer === 'party_primary'
            ? ENROLLED
            : null,
      ),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'nonpartisan' ? NON_PARTISAN : null,
      ),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(submit)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(filed)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized paper or a paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const MA_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-treasurer',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent' && filer !== 'nonpartisan') ||
    !(MA_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < VALID_FROM
  ) {
    return null;
  }
  if (filer === 'nonpartisan' && officeTypeId !== 'county-commission') {
    return null;
  }
  return runPlanFor(filer);
}

export const maCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [MA_COUNTY_STATE],
  trackSets: [MA_COUNTY_PARTY, MA_COUNTY_ASSEMBLY],
  runPlanOfficeTypes: MA_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => maStateCountyCertification(contest),
  countyPay: ({ office, year }) => countyPay(office, year),
  runPlan,
};
