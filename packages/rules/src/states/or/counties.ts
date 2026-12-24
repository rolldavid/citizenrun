// Oregon's counties family part (D-950): the contests, filing tracks, certification and run plans
// of the county offices nominated at the May primary and elected at the November general election
// of even-numbered years (ORS 254.056), the county officers of ORS 204.005 and the district
// attorneys of ORS 8.610.
//
// - or_county_commission: the commissioners of a board of county commissioners (ORS 203.240) or of
//   a county court (ORS 203.111), partisan offices, part of the body elected at each general
//   election (ORS 204.005(1)(e)).
// - or_county_cycle: the officers of ORS 204.005(1)(a) to (d) and the county judge, elected for
//   four years. No statute read gives the year each county elects each officer, so an office gets
//   contests only through its result-derived cycle (D-942) and none without one (D-923).
// - or_county_da: the district attorneys, whose cycles the Secretary of State's abstracts of the
//   2022 and 2024 primaries give county by county.
// - or_county_charter: the boards a county charter or ordinance sets; no charter was read, so the
//   schedule gives no contest and the track set no track (D-923).
// - or_county_partisan: the major-party declaration of candidacy (ORS 249.037), the certificate of
//   nomination of a nonaffiliated or minor-party candidate (ORS 249.722) and, from January 1, 2026,
//   the incumbent's earlier deadline (ORS 260.034).
// - or_county_nonpartisan: the nonpartisan declaration of candidacy in the same window.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { orLocalCertification } from '../statutory-certification.ts';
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

export const OR_COUNTY_COMMISSION = 'or_county_commission';
export const OR_COUNTY_CYCLE = 'or_county_cycle';
export const OR_COUNTY_DA = 'or_county_da';
export const OR_COUNTY_CHARTER = 'or_county_charter';
export const OR_COUNTY_PARTISAN = 'or_county_partisan';
export const OR_COUNTY_NONPARTISAN = 'or_county_nonpartisan';

const STATE = 'OR';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

/** ORS 260.034 (2024 Or. Laws c.9 §17b), operative January 1, 2026 (§23(4)). */
const INCUMBENT_FROM: IsoDate = '2026-01-01';

const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';

/** The Legislature's page of the chapter of an ORS section, such as `249.037`. */
function orsUrl(section: string): string {
  const chapter = section.split('.')[0] ?? '';
  return `${ORS}ors${chapter.padStart(3, '0')}.html`;
}

function cite(
  section: string,
  quote: string,
  citation = `ORS ${section}`,
  validFrom: IsoDate = SERVED_FROM,
): Citation {
  return { citation, sourceUrl: orsUrl(section), quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (ORS 254.056).
const PRIMARY_DAY = cite(
  '254.056',
  '(2) The primary election shall be held on the third Tuesday in May of each even-numbered year. At the primary election precinct committeepersons shall be elected and major political party candidates shall be nominated for offices to be filled at the general election held in that year.',
  'ORS 254.056(2)',
);
const GENERAL_DAY = cite(
  '254.056',
  '(1) The general election shall be held on the first Tuesday after the first Monday in November of each even-numbered year.',
  'ORS 254.056(1)',
);
const COMMISSIONER_ELECTED = cite(
  '204.005',
  '(e) A county commissioner to succeed any commissioner whose term of office expires the following January.',
  'ORS 204.005(1)(e)',
);

const BLUE_BOOK = 'https://sos.oregon.gov/blue-book/';
/** The Secretary of State's abstract of a primary, as the Oregon Blue Book prints it. */
const ABSTRACT_2022 = `${BLUE_BOOK}Documents/elections/2022-primary.pdf`;
const ABSTRACT_2024 = `${BLUE_BOOK}government/Documents/2024-primary.pdf`;

/**
 * The parties whose primary ballots carried county offices: the Secretary of State's abstracts of
 * the May 17, 2022 and May 21, 2024 primaries ("Democrat" and "Republican" contests), and the major
 * parties the Blue Book lists in 2026. A later year takes the last listed year's parties until a
 * newer list is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'republican']],
  [2024, ['democratic', 'republican']],
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function abstractCycle(first: number, url: string): KeyCycleLike {
  return {
    first,
    every: 4,
    citation: {
      citation: `Oregon Secretary of State, Abstract of Votes, ${String(first)} Primary Election: District Attorney`,
      sourceUrl: url,
      quote: 'District Attorney Nonpartisan Total',
      validFrom: SERVED_FROM,
      validTo: null,
    },
  };
}

const DA_2022 = abstractCycle(2022, ABSTRACT_2022);
const DA_2024 = abstractCycle(2024, ABSTRACT_2024);

/**
 * The year each county's district attorney was on the primary ballot, by county GEOID: the 2022
 * abstract's fifteen counties and the 2024 abstract's twenty-one. ORS 8.610 elects each for four
 * years.
 */
const DA_CYCLES: ReadonlyMap<string, KeyCycleLike> = new Map([
  ...[
    '41007', // Clatsop
    '41009', // Columbia
    '41013', // Crook
    '41017', // Deschutes
    '41021', // Gilliam
    '41023', // Grant
    '41035', // Klamath
    '41045', // Malheur
    '41047', // Marion
    '41049', // Morrow
    '41055', // Sherman
    '41057', // Tillamook
    '41061', // Union
    '41063', // Wallowa
    '41067', // Washington
  ].map((geoid): [string, KeyCycleLike] => [geoid, DA_2022]),
  ...[
    '41001', // Baker
    '41003', // Benton
    '41005', // Clackamas
    '41011', // Coos
    '41015', // Curry
    '41019', // Douglas
    '41025', // Harney
    '41027', // Hood River
    '41029', // Jackson
    '41031', // Jefferson
    '41033', // Josephine
    '41037', // Lake
    '41039', // Lane
    '41041', // Lincoln
    '41043', // Linn
    '41051', // Multnomah
    '41053', // Polk
    '41059', // Umatilla
    '41065', // Wasco
    '41069', // Wheeler
    '41071', // Yamhill
  ].map((geoid): [string, KeyCycleLike] => [geoid, DA_2024]),
]);

/**
 * ORS 249.091: a sheriff, county treasurer or county clerk with no more than two candidates is
 * nominated without a primary, so that primary is held only when more than two file and is not a
 * contest (it is known only after filing closes); the general election always is.
 */
const NOMINATED_WITHOUT_PRIMARY: ReadonlySet<string> = new Set([
  'sheriff',
  'county-treasurer',
  'county-clerk',
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`or counties: no rules for ${String(year)}`);
  }
}

/** The third Tuesday in May (ORS 254.056(2)). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function partisanContests(year: number, general: Citation): readonly ContestOut[] {
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

function nonpartisanContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
  if (NOMINATED_WITHOUT_PRIMARY.has(office.officeTypeId)) {
    return [general];
  }
  // ORS 249.088(1): a majority at the primary elects; otherwise the top two meet at the general.
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: true,
    },
    general,
  ];
}

function cycledContests(
  office: OfficeRef,
  year: number,
  cited: KeyCycleLike | undefined,
): readonly ContestOut[] {
  const cycle = cycleOf(office, cited);
  if (cycle === undefined || !inCycle(cycle, year)) {
    return [];
  }
  if (office.partisan === false) {
    return nonpartisanContests(office, year);
  }
  if (office.partisan === true) {
    return partisanContests(year, GENERAL_DAY);
  }
  // Whether the office is on a partisan or a nonpartisan ballot is not known yet.
  return [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  switch (office.schedule) {
    case OR_COUNTY_COMMISSION:
      return partisanContests(year, COMMISSIONER_ELECTED);
    case OR_COUNTY_CYCLE:
      return cycledContests(office, year, undefined);
    case OR_COUNTY_DA:
      return cycledContests(office, year, DA_CYCLES.get(office.countyGeoid ?? ''));
    default:
      return [];
  }
}

// The filing window and its deadlines.
const WINDOW = cite(
  '249.037',
  '(1) Except as otherwise provided in this section, a nominating petition or declaration of candidacy shall be filed not sooner than the 250th day and not later than the 70th day before the date of the nominating election.',
  'ORS 249.037(1)',
);
const DUE_AT_FIVE = cite(
  '246.021',
  '(1) Except as provided in ORS 247.012 and subsection (2) of this section, an election document and an accompanying payment of fees required to be filed with the Secretary of State, county clerk or other filing officer must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due or, if the day due is a Saturday, Sunday or holiday, on the next business day.',
  'ORS 246.021(1)',
);
const INCUMBENT = cite(
  '260.034',
  'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  'ORS 260.034 (2024 Or. Laws c.9 §17b, operative January 1, 2026)',
  INCUMBENT_FROM,
);
const CERTIFICATE_WINDOW = cite(
  '249.722',
  '(1) Except as provided in subsection (3) of this section, a certificate of nomination of a candidate for public office shall be filed not sooner than the 15th day after the date of the primary election and not later than the 70th day before the date of the general election.',
  'ORS 249.722(1)',
);
const CERTIFICATE_FILED = cite(
  '249.722',
  '(b) County office shall be filed with the county clerk.',
  'ORS 249.722(2)(b)',
);
const WITHDRAW_BEFORE_PRIMARY = cite(
  '249.170',
  '(1) A candidate who has filed a declaration of candidacy or a nominating petition may withdraw not later than the 67th day before the date of the primary election by filing a statement of withdrawal with the filing officer with whom the declaration or petition was filed.',
  'ORS 249.170(1)',
);
const WITHDRAW_NOMINEE = cite(
  '249.180',
  'The statement shall be signed by the candidate and filed not later than the 67th day before the general election with the officer with whom the candidate’s declaration of candidacy or nominating petition was filed.',
  'ORS 249.180',
);
const FEE = cite(
  '249.056',
  '(c) County officer, district attorney, county judge who exercises judicial functions or circuit court judge, $50.',
  'ORS 249.056(1)(c)',
);
const DECLARATION_PATH = cite(
  '249.020',
  '(1) An eligible elector may become a candidate for nonpartisan office, or for the nomination to an office by the major political party of which the elector is a member, by filing a nominating petition or a declaration of candidacy.',
  'ORS 249.020(1)',
);
const FILED_WITH_COUNTY = cite(
  '249.035',
  '(2) County office or precinct committeeperson shall be filed with the county elections official.',
  'ORS 249.035(2)',
);
const FILED_WITH_STATE = cite(
  '249.035',
  '(1) State office, United States Senator or Representative in Congress shall be filed with the Secretary of State.',
  'ORS 249.035(1)',
);

const FIVE_PM = '17:00';
const COUNTY_ELECTIONS_OFFICIAL = 'the county elections official';

/** A deadline the statute counts back from an election, moved by ORS 246.021(1). */
function due(anchor: IsoDate, days: number, holidays: StateHolidays): IsoDate {
  const date = daysBefore(anchor, days);
  return roll(date, 'next_business_day', holidays(Number(date.slice(0, 4))));
}

/** The office's filing officer: the Secretary of State for a district attorney (a state office). */
function whereOf(office: OfficeRef): Computed<string> {
  return office.officeTypeId === 'district-attorney'
    ? computed('the Secretary of State', FILED_WITH_STATE)
    : computed(COUNTY_ELECTIONS_OFFICIAL, FILED_WITH_COUNTY);
}

function declarationTrack(
  kind: 'party_primary' | 'nonpartisan' | 'incumbent',
  office: OfficeRef,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const incumbent = kind === 'incumbent';
  const closes = due(primary, incumbent ? 77 : 70, holidays);
  return {
    track: kind,
    opensOn: computed(daysBefore(primary, 250), WINDOW),
    closesOn: computed(closes, incumbent ? INCUMBENT : WINDOW),
    closesTime: computed(FIVE_PM, DUE_AT_FIVE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 5000 } as const, FEE),
    signatures: computed({ kind: 'none' } as const, DECLARATION_PATH),
    // The nominating petition in place of the declaration needs 500 signatures or a share of a
    // past vote, whichever is less (ORS 249.068(2), 249.072(2)), which no SignatureRule expresses.
    alternatives: [],
    whereToFile: whereOf(office),
    withdrawalDeadline: computed(due(primary, 67, holidays), WITHDRAW_BEFORE_PRIMARY),
  };
}

function certificateTrack(
  kind: 'independent' | 'incumbent',
  primary: IsoDate,
  general: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const incumbent = kind === 'incumbent';
  return {
    track: kind,
    opensOn: computed(addDays(primary, 15), CERTIFICATE_WINDOW),
    closesOn: computed(
      due(general, incumbent ? 77 : 70, holidays),
      incumbent ? INCUMBENT : CERTIFICATE_WINDOW,
    ),
    closesTime: computed(FIVE_PM, DUE_AT_FIVE),
    petitionOpens: null,
    petitionDue: null,
    // Certificate of nomination requires no filing fee; its signatures are one percent
    // of the district's vote for presidential electors (ORS 249.740(1)), a base no SignatureRule
    // names.
    fee: computed({ kind: 'none' }, CERTIFICATE_WINDOW),
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county clerk', CERTIFICATE_FILED),
    withdrawalDeadline: computed(due(general, 67, holidays), WITHDRAW_NOMINEE),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== OR_COUNTY_PARTISAN && office.trackSet !== OR_COUNTY_NONPARTISAN) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const primary = primaryDate(year);
  const withIncumbent = contest.date >= INCUMBENT_FROM;
  if (office.trackSet === OR_COUNTY_PARTISAN) {
    if (contest.kind === 'primary') {
      return [
        declarationTrack('party_primary', office, primary, holidays),
        ...(withIncumbent ? [declarationTrack('incumbent', office, primary, holidays)] : []),
      ];
    }
    if (contest.kind === 'general') {
      const general = novemberElectionDay(year);
      return [
        certificateTrack('independent', primary, general, holidays),
        ...(withIncumbent ? [certificateTrack('incumbent', primary, general, holidays)] : []),
      ];
    }
    return [];
  }
  // Nonpartisan candidates file once, in the window before the primary; an office nominated
  // without a primary (ORS 249.091) files it for its general election.
  const files =
    contest.kind === 'primary' ||
    (contest.kind === 'general' && NOMINATED_WITHOUT_PRIMARY.has(office.officeTypeId));
  if (!files) {
    return [];
  }
  return [
    declarationTrack('nonpartisan', office, primary, holidays),
    ...(withIncumbent ? [declarationTrack('incumbent', office, primary, holidays)] : []),
  ];
}

// ORS 254.555(1): the Secretary of State canvasses the offices it receives filings for (the
// district attorney) not later than the 37th day after the election. ORS 254.545(5) gives the
// county clerk's certificate for county offices no day.
const STATE_CANVASS = cite(
  '254.555',
  '(1) Except as provided in ORS 254.548 or as necessary to comply with federal law concerning the issuance of a certificate of ascertainment of presidential electors, not later than the 37th day after any election, the Secretary of State, regarding offices for which the secretary receives filings for nomination, shall:',
  'ORS 254.555(1)',
);

function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  if (office.officeTypeId !== 'district-attorney') {
    return orLocalCertification(contest, holidays);
  }
  // ORS 187.010(3) lets an act due on a holiday be done on the next business day.
  const date = addDays(contest.date, 37);
  return computed(
    roll(date, 'next_business_day', holidays(Number(date.slice(0, 4)))),
    STATE_CANVASS,
  );
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBLE = noteOf(
  cite(
    '204.016',
    '(1) A person is not eligible to serve in any office listed in ORS 204.005 unless the person is a citizen of the United States and an elector under the Oregon Constitution.',
    'ORS 204.016(1)',
  ),
);
const DA_ELIGIBLE = noteOf(
  cite(
    '8.630',
    'A person elected district attorney must, at the time of election, have been admitted to practice in the Supreme Court of Oregon.',
  ),
);
const PARTY_LINE = noteOf(
  cite(
    '249.046',
    '(1) If a candidate has not been a member of the major political party for at least 180 days before the deadline for filing a nominating petition or declaration of candidacy, the candidate shall not be entitled to receive the nomination of that major political party.',
    'ORS 249.046(1)',
  ),
);
const OTHER_LINE = noteOf(
  cite(
    '249.705',
    'A minor political party, assembly of electors or individual electors may nominate one candidate for each partisan public office to be filled at the general election by preparing and filing a certificate of nomination as provided in ORS 249.712 to 249.850.',
  ),
);
const CERTIFICATE_SIGNATURES = noteOf(
  cite(
    '249.740',
    '(1)(a) A certificate of nomination made by individual electors shall contain a number of signatures of electors in the electoral district equal to not less than one percent of the total votes cast in the electoral district for which the nomination is intended to be made, for all candidates for presidential electors at the most recent presidential election.',
    'ORS 249.740(1)(a)',
  ),
);
const FEE_NOTE = noteOf(FEE);
const FILE_NOTE = noteOf(FILED_WITH_COUNTY);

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

type Filer = 'party_primary' | 'independent' | 'nonpartisan';

function runPlanFor(officeTypeId: string, filer: Filer): RunPlanTemplate {
  const independent = filer === 'independent';
  const da = officeTypeId === 'district-attorney';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], da ? DA_ELIGIBLE : ELIGIBLE),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'nonpartisan' ? null : independent ? OTHER_LINE : PARTY_LINE,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? CERTIFICATE_SIGNATURES : null,
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        noteOf(independent ? CERTIFICATE_WINDOW : WINDOW),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], independent ? null : FEE_NOTE),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        independent ? noteOf(CERTIFICATE_FILED) : da ? noteOf(FILED_WITH_STATE) : FILE_NOTE,
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const OR_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'county-clerk',
  'county-assessor',
  'county-treasurer',
  'district-attorney',
] as const;

/** The filers each office type's offices have: commissioners are partisan, the rest nonpartisan. */
function filersOf(officeTypeId: string): readonly Filer[] {
  return officeTypeId === 'county-commission' ? ['party_primary', 'independent'] : ['nonpartisan'];
}

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !(OR_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    !(filersOf(officeTypeId) as readonly string[]).includes(filer) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(officeTypeId, filer as Filer);
}

export const orCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [OR_COUNTY_COMMISSION, OR_COUNTY_CYCLE, OR_COUNTY_DA, OR_COUNTY_CHARTER],
  trackSets: [OR_COUNTY_PARTISAN, OR_COUNTY_NONPARTISAN, OR_COUNTY_CHARTER],
  runPlanOfficeTypes: OR_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
