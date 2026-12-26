// Florida's counties family part (D-950, D-951): the contests, filing tracks, run plans and county
// pay of the county offices, the state attorneys and public defenders, and Miami-Dade County's
// charter offices that the fragment writes. Each party nominates at the primary, the Tuesday eleven
// weeks before the November general election, where the highest vote nominates, so there is no
// runoff (D-322). Which even years an office is elected in follows from its template's stagger
// groups (PIPE-expand step 8); the county commissioners, one entry per district, are elected in the
// years their template key gives (D-894). County candidates qualify with the supervisor of elections
// from noon of the 71st day to noon of the 67th day before the primary, and state attorneys and
// public defenders with the Department of State from noon of the 120th to noon of the 116th day;
// the qualifying fee is a share of the office's salary, a petition of one percent of the area's
// registered voters takes its place, and write-in candidates qualify in the same period. No section
// moves these days off a weekend or holiday, as the Division of Elections' calendars say, so none
// is rolled (D-330). Miami-Dade County's mayor, commissioners and property appraiser are elected on
// a nonpartisan ballot at the primary, a majority electing, with a runoff at the general election,
// and qualify from the 84th day to noon of the 70th day before it. County pay is the chapter 145
// formula of `flCountyPay` (D-317).
import { chapter99Plan, with2026Oaths, writeInOfficer } from './chapter99.ts';
import type { StateRulesPart } from '../../compose.ts';
import { flCountyCertification } from '../statutory-certification.ts';
import { addDays, novemberElectionDay } from '../../dates.ts';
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
import { statute } from './statutes.ts';
import { flCountyPay } from '../fl-county-pay.ts';

export const FL_COUNTY_PARTISAN = 'fl_county_partisan';
export const FL_COUNTY_STATE_ATTORNEY = 'fl_county_state_attorney';
export const FL_COUNTY_MIAMI_DADE = 'fl_county_miami_dade';

const IDS: readonly string[] = [FL_COUNTY_PARTISAN, FL_COUNTY_STATE_ATTORNEY, FL_COUNTY_MIAMI_DADE];

const STATE = 'FL';

// The Florida Statutes and Constitution as the Florida Legislature publishes them, and Miami-Dade
// County's Home Rule Charter and its Elections Department's published qualifying dates.
const MIAMI_DADE_CHARTER = 'https://www.miamidade.gov/charter/library/home-rule-charter.pdf';
const MIAMI_DADE_2020_DATES =
  'https://www.miamidade.gov/elections/library/qualifying-handbook/summary-of-2020-qualifying-dates.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election dates (ss. 100.031 and 100.061).
const GENERAL_ELECTION = cite(
  's. 100.031, F.S.',
  statute('100.031'),
  'A general election shall be held in each county on the first Tuesday after the first Monday in November of each even-numbered year',
);
const PRIMARY = cite(
  's. 100.061, F.S.',
  statute('100.061'),
  'In each year in which a general election is held, a primary election for nomination of candidates of political parties shall be held on the Tuesday 11 weeks prior to the general election. The candidate receiving the highest number of votes cast in each contest in the primary election shall be declared nominated for such office.',
);
/** Eleven weeks before the general election (s. 100.061). */
const PRIMARY_BEFORE_GENERAL = 77;

// The county commissioners' years (s. 100.041(2)(a)).
const ODD_DISTRICTS = cite(
  's. 100.041(2)(a), F.S.',
  statute('100.041'),
  'each county commissioner from an odd-numbered district shall be elected at the general election in each year the number of which is a multiple of 4',
);
const EVEN_DISTRICTS = cite(
  's. 100.041(2)(a), F.S.',
  statute('100.041'),
  'each county commissioner from an even-numbered district shall be elected at the general election in each even-numbered year the number of which is not a multiple of 4',
);
// Miami-Dade County's commissioners (Home Rule Charter s. 3.01(A)) and its nonpartisan elections.
const MIAMI_DADE_YEARS = cite(
  'Miami-Dade County Home Rule Charter, s. 3.01(A)',
  MIAMI_DADE_CHARTER,
  'The election of the Commissioners from even- numbered districts shall be held in 1994 and every four years thereafter and the election of Commissioners from odd-numbered districts shall be held in 1996 and every four years thereafter at the time of the state primary elections.',
);
const MIAMI_DADE_MAJORITY = cite(
  'Miami-Dade County Home Rule Charter, s. 3.01(B)',
  MIAMI_DADE_CHARTER,
  'A candidate for County Commission or Mayor must receive a majority of the votes cast to be elected. Effective with the election for County Commission in 2004, if no candidate receives a majority of the votes cast there will be a runoff election at the time of the general election following the state primary election between the two candidates receiving the highest number of votes.',
);
const MIAMI_DADE_APPRAISER = cite(
  'Miami-Dade County Home Rule Charter, s. 5.04(A)',
  MIAMI_DADE_CHARTER,
  'Commencing with the general election to be held in November 2008 and every four years thereafter, the Miami-Dade County Property Appraiser shall be elected on a nonpartisan basis, by a majority of the qualified electors voting at a county-wide election held within Miami-Dade County, Florida.',
);
const FOUR_YEARS = 4;

type KeyCycle = { readonly first: number; readonly citation: Citation };

/** The commissioner entries of the fragment, by template key, with the years their law gives. */
const COMMISSIONER_CYCLES: ReadonlyMap<string, KeyCycle> = new Map([
  ...[1, 2, 3, 4, 5].map((n): [string, KeyCycle] => [
    `county-commissioner-district-${String(n)}`,
    n % 2 === 1
      ? { first: 2024, citation: ODD_DISTRICTS }
      : { first: 2022, citation: EVEN_DISTRICTS },
  ]),
  ...[1, 2, 3, 4, 5].map((n): [string, KeyCycle] => [
    `county-commissioner-charter-district-${String(n)}`,
    n % 2 === 1
      ? { first: 2024, citation: ODD_DISTRICTS }
      : { first: 2022, citation: EVEN_DISTRICTS },
  ]),
  ...[1, 2, 3, 4, 5].map((n): [string, KeyCycle] => [
    `volusia-county-commissioner-district-${String(n)}`,
    n % 2 === 1
      ? { first: 2024, citation: ODD_DISTRICTS }
      : { first: 2022, citation: EVEN_DISTRICTS },
  ]),
  ...[1, 2, 3, 4, 5].map((n): [string, KeyCycle] => [
    `orange-county-commissioner-district-${String(n)}`,
    n % 2 === 1
      ? { first: 2024, citation: ODD_DISTRICTS }
      : { first: 2022, citation: EVEN_DISTRICTS },
  ]),
  ...Array.from({ length: 13 }, (_, i) => i + 1).map((n): [string, KeyCycle] => [
    `miami-dade-commissioner-district-${String(n)}`,
    { first: n % 2 === 0 ? 1994 : 1996, citation: MIAMI_DADE_YEARS },
  ]),
]);

// Qualifying (s. 99.061): the periods, the noon hours, the officer, the write-in candidate.
const COUNTY_PERIOD = cite(
  's. 99.061(2), F.S.',
  statute('99.061'),
  'each person seeking to qualify for nomination or election to a county office, or district office not covered by subsection (1), shall file his or her qualification papers with, and pay the qualifying fee, which shall consist of the filing fee and election assessment, and party assessment, if any has been levied, to, the supervisor of elections of the county, or shall qualify by the petition process pursuant to s. 99.095 with the supervisor of elections, at any time after noon of the 1st day for qualifying, which shall be the 71st day prior to the primary election, but not later than noon of the 67th day prior to the date of the primary election.',
);
const STATE_ATTORNEY_PERIOD = cite(
  's. 99.061(1), F.S.',
  statute('99.061'),
  'the 120th day prior to the primary election, but not later than noon of the 116th day prior to the date of the primary election, for persons seeking to qualify for nomination or election to federal office or to the office of the state attorney or the public defender',
);
const STATE_ATTORNEY_OFFICER = cite(
  's. 99.061(1), F.S.',
  statute('99.061'),
  'each person seeking to qualify for nomination or election to a federal, state, or multicounty district office, other than election to a judicial office as defined in chapter 105 or the office of school board member, shall file his or her qualification papers with, and pay the qualifying fee, which shall consist of the filing fee and election assessment, and party assessment, if any has been levied, to, the Department of State',
);
const WRITE_IN = cite(
  's. 99.061(4)(a), F.S.',
  statute('99.061'),
  'Each person seeking to qualify for election to office as a write-in candidate shall file his or her qualification papers with the respective qualifying officer at any time after noon of the 1st day for qualifying, but not later than noon of the last day of the qualifying period for the office sought.',
);
const NO_PARTY = cite(
  's. 99.0955(1), F.S.',
  statute('99.0955'),
  'Each person seeking to qualify for election as a candidate with no party affiliation shall file his or her qualifying papers and pay the qualifying fee or qualify by the petition process pursuant to s. 99.095 with the officer and during the times and under the circumstances prescribed in s. 99.061. Upon qualifying, the candidate is entitled to have his or her name placed on the general election ballot.',
);
const COUNTY_OPENS = 71;
const COUNTY_CLOSES = 67;
const STATE_ATTORNEY_OPENS = 120;
const STATE_ATTORNEY_CLOSES = 116;

// The qualifying fee (s. 99.092(1)): every part in one section.
const FEE_PARTS =
  'The amount of the filing fee is 3 percent of the annual salary of the office. The amount of the election assessment is 1 percent of the annual salary of the office sought. The election assessment shall be transferred to the Elections Commission Trust Fund. The amount of the party assessment is 2 percent of the annual salary.';
const FEE_PARTY = cite('s. 99.092(1), F.S.', statute('99.092'), FEE_PARTS);
const FEE_NO_PARTY = cite(
  's. 99.092(1), F.S.; s. 99.0955(2), F.S.',
  statute('99.092'),
  'The amount of the filing fee is 3 percent of the annual salary of the office. The amount of the election assessment is 1 percent of the annual salary of the office sought.',
);
const FEE_WRITE_IN = cite(
  's. 99.092(1), F.S.',
  statute('99.092'),
  'Each person seeking to qualify for nomination or election to any office, except a person seeking to qualify by the petition process pursuant to s. 99.095 and except a person seeking to qualify as a write-in candidate, shall pay a qualifying fee',
);
/** The filing fee, election assessment and party assessment together. */
const PARTY_PERCENT = 6;
/** The filing fee and election assessment of a candidate with no party affiliation. */
const NO_PARTY_PERCENT = 4;

// The petition in lieu of the fee (s. 99.095).
const PETITION = cite(
  's. 99.095(2)(a), F.S.',
  statute('99.095'),
  'a candidate must obtain the number of signatures of voters in the geographical area represented by the office sought equal to at least 1 percent of the total number of registered voters of that geographical area, as shown by the compilation by the department for the immediately preceding general election.',
);
const PETITION_DUE = cite(
  's. 99.095(3), F.S.',
  statute('99.095'),
  'Each petition must be submitted before noon of the 28th day preceding the first day of the qualifying period for the office sought to the supervisor of elections of the county in which such petition was circulated.',
);
const PETITION_AFTER_TREASURER = cite(
  's. 99.095(2)(a), F.S.',
  statute('99.095'),
  'Signatures may not be obtained until the candidate has filed the appointment of campaign treasurer and designation of campaign depository pursuant to s. 106.021 and are valid only for the qualifying period immediately following such filings.',
);
const PETITION_PERCENT = 1;
const PETITION_BEFORE_QUALIFYING = 28;

// Miami-Dade County's charter offices: qualifying, the fee and the petition (s. 3.04).
const MIAMI_DADE_PERIOD = cite(
  'Miami-Dade County Home Rule Charter, s. 3.04(A)',
  MIAMI_DADE_CHARTER,
  'All candidates for the office of Mayor or County Commissioner shall qualify with the Clerk of the Circuit Court no earlier than the 84th day and no later than noon on the 70th day prior to the date of the election at which he is a candidate in the method provided by law or ordinance, and shall pay a filing fee of $300.',
);
const MIAMI_DADE_APPRAISER_PERIOD = cite(
  'Miami-Dade County Code of Ordinances, s. 2-69(c) (Miami-Dade Elections, Summary of 2020 Candidate Qualifying Dates)',
  MIAMI_DADE_2020_DATES,
  'No earlier than noon on the 84th day and no later than noon on the 70th day prior to the date of the election at which he or she is a candidate',
);
const MIAMI_DADE_PETITION = cite(
  'Miami-Dade County Home Rule Charter, s. 3.04(B)',
  MIAMI_DADE_CHARTER,
  'A candidate who seeks to qualify without paying the Qualifying Fee must obtain the number of signatures of voters in the geographical area represented by the office sought equal to at least 1 percent of the total number of registered voters of that geographical area, as shown by the compilation by the Supervisor of Elections for the immediately preceding general election.',
);
const MIAMI_DADE_PETITION_DUE = cite(
  'Miami-Dade County Home Rule Charter, s. 3.04(B)',
  MIAMI_DADE_CHARTER,
  'Each petition must be submitted before noon of the 28th day preceding the first day of the qualifying period for the office sought to the Supervisor of Elections.',
);
const MIAMI_DADE_OPENS = 84;
const MIAMI_DADE_CLOSES = 70;

/** The parties that nominate at the primary. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`fl counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (!IDS.includes(id)) {
    throw new RangeError(`fl counties: unknown ${kind} ${id}`);
  }
}

/** The primary of an even year: the Tuesday eleven weeks before the general election. */
function primaryOf(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -PRIMARY_BEFORE_GENERAL);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const keyed = COMMISSIONER_CYCLES.get(office.templateKey);
  if (keyed !== undefined && (year - keyed.first) % FOUR_YEARS !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  const general = novemberElectionDay(year);
  if (office.schedule === FL_COUNTY_MIAMI_DADE) {
    // A majority at the primary elects; otherwise the two leading candidates meet in a runoff at
    // the general election (D-329).
    const rule =
      office.officeTypeId === 'county-assessor' ? MIAMI_DADE_APPRAISER : MIAMI_DADE_MAJORITY;
    return [
      {
        date: primary,
        kind: 'primary',
        party: null,
        dateCitation: keyed?.citation ?? PRIMARY,
        electsOutright: true,
      },
      { date: general, kind: 'general', party: null, dateCitation: rule, electsOutright: false },
    ];
  }
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY,
      electsOutright: false,
    })),
    {
      date: general,
      kind: 'general',
      party: null,
      // A commissioner's general cites the section that gives its district's years (D-894).
      dateCitation: keyed?.citation ?? GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

type Period = {
  readonly opens: number;
  readonly closes: number;
  readonly citation: Citation;
  readonly officer: Computed<string>;
};

const COUNTY: Period = {
  opens: COUNTY_OPENS,
  closes: COUNTY_CLOSES,
  citation: COUNTY_PERIOD,
  officer: computed('The supervisor of elections of the county', COUNTY_PERIOD),
};
const STATE_ATTORNEY: Period = {
  opens: STATE_ATTORNEY_OPENS,
  closes: STATE_ATTORNEY_CLOSES,
  citation: STATE_ATTORNEY_PERIOD,
  officer: computed('The Department of State', STATE_ATTORNEY_OFFICER),
};

/** One filer's track in the qualifying period of the primary of `primary`. */
function partisanTrack(
  track: 'party_primary' | 'independent' | 'write_in',
  period: Period,
  primary: IsoDate,
): TrackOut {
  const opensOn = addDays(primary, -period.opens);
  const citation = track === 'write_in' ? WRITE_IN : period.citation;
  const petition = track !== 'write_in';
  return {
    track,
    opensOn: computed(opensOn, citation),
    closesOn: computed(addDays(primary, -period.closes), citation),
    closesTime: computed('12:00', citation),
    petitionOpens: null,
    petitionDue: petition
      ? computed(addDays(opensOn, -PETITION_BEFORE_QUALIFYING), PETITION_DUE)
      : null,
    fee:
      track === 'party_primary'
        ? computed({ kind: 'percent_of_annual_pay', percent: PARTY_PERCENT }, FEE_PARTY)
        : track === 'independent'
          ? computed({ kind: 'percent_of_annual_pay', percent: NO_PARTY_PERCENT }, FEE_NO_PARTY)
          : computed({ kind: 'none' }, FEE_WRITE_IN),
    signatures: computed(
      { kind: 'none' },
      track === 'party_primary' ? FEE_PARTY : track === 'independent' ? FEE_NO_PARTY : FEE_WRITE_IN,
    ),
    alternatives: petition
      ? [
          {
            kind: 'petition_in_lieu_of_fee',
            signatures: computed(
              { kind: 'percent_of_registered', percent: PETITION_PERCENT },
              PETITION,
            ),
          },
        ]
      : [],
    whereToFile:
      track === 'write_in'
        ? writeInOfficer(opensOn, period.officer, computed('The qualifying officer', WRITE_IN))
        : period.officer,
    withdrawalDeadline: null,
  };
}

/**
 * The nonpartisan track of a Miami-Dade charter office: the 84th day to noon of the 70th day before
 * the election. The fee is the charter's $300 with the election assessment of s. 99.092(1), two
 * sections, so it is not given (the record quotes both).
 */
function miamiDadeTrack(office: OfficeRef, election: IsoDate): TrackOut {
  const citation =
    office.officeTypeId === 'county-assessor' ? MIAMI_DADE_APPRAISER_PERIOD : MIAMI_DADE_PERIOD;
  const opensOn = addDays(election, -MIAMI_DADE_OPENS);
  return {
    track: 'nonpartisan',
    opensOn: computed(opensOn, citation),
    closesOn: computed(addDays(election, -MIAMI_DADE_CLOSES), citation),
    closesTime: computed('12:00', citation),
    petitionOpens: null,
    petitionDue: computed(addDays(opensOn, -PETITION_BEFORE_QUALIFYING), MIAMI_DADE_PETITION_DUE),
    fee: null,
    signatures: computed({ kind: 'none' }, citation),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: PETITION_PERCENT },
          MIAMI_DADE_PETITION,
        ),
      },
    ],
    whereToFile: computed('The Miami-Dade County Elections Department', citation),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  if (office.trackSet === FL_COUNTY_MIAMI_DADE) {
    // The runoff at the general election takes no filing.
    return contest.kind === 'primary' ? [miamiDadeTrack(office, contest.date)] : [];
  }
  const period = office.trackSet === FL_COUNTY_STATE_ATTORNEY ? STATE_ATTORNEY : COUNTY;
  if (contest.kind === 'primary') {
    return [partisanTrack('party_primary', period, primary)];
  }
  if (contest.kind === 'general') {
    return [
      partisanTrack('independent', period, primary),
      partisanTrack('write_in', period, primary),
    ];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds.
// Petitions are due 28 days before qualifying opens (petition_due, the generic anchor). No section
// read gives the campaign-finance registration a deadline, so the plan has no register_committee
// step.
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

function runPlanFor(
  filer: 'party_primary' | 'independent' | 'nonpartisan',
  officeTypeId: string,
): RunPlanTemplate {
  const nonpartisan = filer === 'nonpartisan';
  const where =
    officeTypeId === 'district-attorney'
      ? note(STATE_ATTORNEY_OFFICER)
      : officeTypeId === 'county-row-other'
        ? null
        : nonpartisan
          ? null
          : note(COUNTY_PERIOD);
  const fee = nonpartisan
    ? note(MIAMI_DADE_PERIOD)
    : note(filer === 'party_primary' ? FEE_PARTY : FEE_NO_PARTY);
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'independent' ? note(NO_PARTY) : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(nonpartisan ? MIAMI_DADE_PETITION_DUE : PETITION_AFTER_TREASURER),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], fee),
      step('file_paperwork', 'always', 'closes_on', [], where),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose party-primary and no-party run plans this part answers. */
export const FL_COUNTY_PARTISAN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'district-attorney',
] as const;

/** The office types whose nonpartisan run plan this part answers: Miami-Dade's charter offices. */
export const FL_COUNTY_NONPARTISAN_PLAN_TYPES = [
  'county-executive',
  'county-commission',
  'county-assessor',
] as const;

export const FL_COUNTY_RUN_PLAN_TYPES: readonly string[] = [
  ...new Set<string>([...FL_COUNTY_PARTISAN_PLAN_TYPES, ...FL_COUNTY_NONPARTISAN_PLAN_TYPES]),
];

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === 'write_in' &&
    (FL_COUNTY_PARTISAN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  )
    return chapter99Plan(on, 'ordinary', filer);
  if (on < SERVED_FROM) {
    return null;
  }
  if (
    (filer === 'party_primary' || filer === 'independent') &&
    (FL_COUNTY_PARTISAN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return with2026Oaths(runPlanFor(filer, officeTypeId), on, '99');
  }
  if (
    filer === 'nonpartisan' &&
    (FL_COUNTY_NONPARTISAN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return with2026Oaths(runPlanFor(filer, officeTypeId), on, '99');
  }
  return null;
}

export const flCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: IDS,
  trackSets: IDS,
  runPlanOfficeTypes: FL_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  // No day is rolled, so the state's holidays are not read (D-330).
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }) => flCountyCertification(contest),
  runPlan,
  // Chapter 145's formula by county population, with the charter counties' officers null (D-317).
  countyPay: (input) => flCountyPay(input),
};
