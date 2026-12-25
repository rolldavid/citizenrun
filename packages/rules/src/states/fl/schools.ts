// Florida's school and education family part (D-950): the district school boards and the elected
// district school superintendents. School board members are elected on a nonpartisan ballot at the
// primary, the Tuesday eleven weeks before the November general election; a candidate with a
// majority there is elected, and otherwise the two leading candidates meet at the general election
// (s. 105.051(1)(b)). Boards are elected in parts in every even year; Miami-Dade's single-member
// residence areas are elected in the years the Supervisor of Elections' qualifying documents give
// them, the odd areas in 2020 and 2024 and the even ones in 2022 and 2026 (D-894, D-923). Candidates
// qualify with the supervisor of elections from noon of the 71st day to noon of the 67th day before
// the primary (s. 105.031(1)); the qualifying fee is 3 percent of the salary with an election
// assessment of 1 percent (s. 105.031(3)), which a petition of 1 percent of the district's
// registered electors replaces (s. 105.035), and a write-in candidate qualifies in the same period
// with no fee, for the general election ballot (s. 105.041(4)). An elected superintendent is
// chosen on the party ballot in each year that is a multiple of four (Art. IX, s. 5, Fla. Const.;
// s. 100.041(1)), qualifying in the county period of s. 99.061(2). No section moves a qualifying
// day off a weekend or holiday, so none is rolled (D-330).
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

/** The district school boards: contests and filing tracks. */
export const FL_SCHOOL_BOARD = 'fl_school_board';
/** The elected district school superintendents: contests and filing tracks. */
export const FL_SCHOOL_SUPERINTENDENT = 'fl_school_superintendent';

const IDS: readonly string[] = [FL_SCHOOL_BOARD, FL_SCHOOL_SUPERINTENDENT];

/** The office types whose run plans this part answers. */
export const FL_SCHOOL_RUN_PLAN_TYPES = ['school-board', 'school-superintendent'] as const;

const STATE = 'FL';
/** The first year served: the earliest published year the fixtures reproduce. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2020-01-01';

function statute(path: string): string {
  return `https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=${path}.html`;
}
const S100_031 = statute('0100-0199/0100/Sections/0100.031');
const S100_041 = statute('0100-0199/0100/Sections/0100.041');
const S100_061 = statute('0100-0199/0100/Sections/0100.061');
const S105_031 = statute('0100-0199/0105/Sections/0105.031');
const S105_035 = statute('0100-0199/0105/Sections/0105.035');
const S105_041 = statute('0100-0199/0105/Sections/0105.041');
const S105_051 = statute('0100-0199/0105/Sections/0105.051');
const S99_061 = statute('0000-0099/0099/Sections/0099.061');
const S99_0955 = statute('0000-0099/0099/Sections/0099.0955');
const S99_092 = statute('0000-0099/0099/Sections/0099.092');
const S99_095 = statute('0000-0099/0099/Sections/0099.095');
const S106_021 = statute('0100-0199/0106/Sections/0106.021');
const S1001_361 = statute('1000-1099/1001/Sections/1001.361');
const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';
const MIAMI_DADE_2022 =
  'https://www.miamidade.gov/elections/library/qualifying-handbook/qualifying-dates.pdf';
const MIAMI_DADE_2020 =
  'https://www.miamidade.gov/elections/library/qualifying-handbook/school-board.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election dates (ss. 100.031, 100.061, 105.051).
const GENERAL_ELECTION = cite(
  's. 100.031, F.S.',
  S100_031,
  'A general election shall be held in each county on the first Tuesday after the first Monday in November of each even-numbered year',
);
const PRIMARY = cite(
  's. 100.061, F.S.',
  S100_061,
  'In each year in which a general election is held, a primary election for nomination of candidates of political parties shall be held on the Tuesday 11 weeks prior to the general election.',
);
const NONPARTISAN_PRIMARY = cite(
  's. 105.051(1)(b), F.S.',
  S105_051,
  'If two or more candidates, neither of whom is a write-in candidate, qualify for such an office, the names of those candidates shall be placed on the ballot at the primary election. If any candidate for such office receives a majority of the votes cast for such office in the primary election, the name of the candidate who receives such majority shall not appear on any other ballot unless a write-in candidate has qualified for such office.',
);
/** Eleven weeks before the general election (s. 100.061). */
const PRIMARY_BEFORE_GENERAL = 77;

// The years (Art. IX, ss. 4(a) and 5; s. 100.041(1)) and Miami-Dade's residence areas.
export const FL_SCHOOL_BOARD_YEARS = cite(
  'Art. IX, s. 4(a), Fla. Const.',
  CONSTITUTION,
  'In each school district there shall be a school board composed of five or more members chosen by vote of the electors in a nonpartisan election for appropriately staggered terms of four years, as provided by law.',
);
export const FL_SUPERINTENDENT_YEARS = cite(
  's. 100.041(1), F.S.',
  S100_041,
  'In each county, a clerk of the circuit court, sheriff, superintendent of schools, property appraiser, and tax collector shall be chosen by the qualified electors at the general election in each year the number of which is a multiple of 4.',
);
const MIAMI_DADE_ODD = cite(
  'Miami-Dade Elections Department, 2020 School Board Member Candidate Qualifying Information',
  MIAMI_DADE_2020,
  '2020 Petition Signature Requirements by District For Miami-Dade County School Board Members Registered Voters as of Book Closing for November 6, 2018 General Election District Total Registered Voters In District 1% of Total Registered Voters 1 158,289 1,583 3 151,381 1,514 5 136,171 1,362 7 180,897 1,809 9 178,006 1,781',
);
const MIAMI_DADE_EVEN = cite(
  'Miami-Dade County Elections Department, Summary of 2022 Qualifying Information for Miami-Dade County Candidates',
  MIAMI_DADE_2022,
  'SCHOOL BOARD (Nonpartisan, Even-Numbered District Seats)',
);
const FOUR_YEARS = 4;

type KeyCycle = { readonly first: number; readonly citation: Citation };

/** Miami-Dade's residence-area entries, by template key, with the years the documents give. */
const MIAMI_DADE_CYCLES: ReadonlyMap<string, KeyCycle> = new Map(
  Array.from({ length: 9 }, (_, i) => i + 1).map((n): [string, KeyCycle] => [
    `miami-dade-school-board-district-${String(n)}`,
    n % 2 === 1
      ? { first: 2020, citation: MIAMI_DADE_ODD }
      : { first: 2022, citation: MIAMI_DADE_EVEN },
  ]),
);

// School board qualifying (ss. 105.031, 105.035, 105.041).
export const FL_SCHOOL_BOARD_PERIOD = cite(
  's. 105.031(1), F.S.',
  S105_031,
  'Candidates for the office of school board member shall qualify no earlier than noon of the 71st day, and no later than noon of the 67th day, before the primary election.',
);
const BOARD_OFFICER = cite(
  's. 105.031(1), F.S.',
  S105_031,
  'Except for candidates for judicial office, nonpartisan candidates for multicounty office shall qualify with the Division of Elections of the Department of State and nonpartisan candidates for countywide or less than countywide office shall qualify with the supervisor of elections.',
);
const BOARD_FEE = cite(
  's. 105.031(3), F.S.',
  S105_031,
  'The amount of the filing fee is 3 percent of the annual salary of the office sought. The amount of the election assessment is 1 percent of the annual salary of the office sought.',
);
const BOARD_WRITE_IN_FEE = cite(
  's. 105.031(3), F.S.',
  S105_031,
  'Each candidate qualifying for election to a judicial office or the office of school board member, except write-in judicial or school board candidates, shall, during the time for qualifying, pay to the officer with whom he or she qualifies a qualifying fee, which shall consist of a filing fee and an election assessment, or qualify by the petition process.',
);
const BOARD_WRITE_IN = cite(
  's. 105.041(4), F.S.',
  S105_041,
  'Space shall be made available on the general election ballot for an elector to write in the name of a write-in candidate for judge of a circuit court or county court or member of a school board if a candidate has qualified as a write-in candidate for such office pursuant to s. 105.031 .',
);
const BOARD_PETITION = cite(
  's. 105.035(3), F.S.',
  S105_035,
  'Each candidate for election to a judicial office or the office of school board member shall obtain the signature of a number of qualified electors equal to at least 1 percent of the total number of registered electors of the district, circuit, county, or other geographic entity represented by the office sought as shown by the compilation by the Department of State for the last preceding general election.',
);
const BOARD_PETITION_DUE = cite(
  's. 105.035(4)(b), F.S.',
  S105_035,
  'Each candidate seeking to qualify for election to the office of county court judge or the office of school board member from a single county school district pursuant to this section shall submit his or her petition, prior to noon of the 28th day preceding the first day of the qualifying period for the office sought, to the supervisor of elections of the county for which such petition was circulated.',
);
const BOARD_PETITION_AFTER_TREASURER = cite(
  's. 105.035(3), F.S.',
  S105_035,
  'Signatures may not be obtained until the candidate has filed the appointment of campaign treasurer and designation of campaign depository pursuant to s. 106.021 .',
);
const BOARD_ELECTORS = cite(
  's. 1001.361, F.S.',
  S1001_361,
  'Each elected candidate for district school board member must, by the date she or he assumes office, be a resident of the district school board member residence area from which she or he was elected.',
);
/** The filing fee and the election assessment (s. 105.031(3)). */
const BOARD_PERCENT = 4;

// Superintendent qualifying (ss. 99.061(2), 99.092, 99.095, 99.0955).
export const FL_SUPERINTENDENT_PERIOD = cite(
  's. 99.061(2), F.S.',
  S99_061,
  'each person seeking to qualify for nomination or election to a county office, or district office not covered by subsection (1), shall file his or her qualification papers with, and pay the qualifying fee, which shall consist of the filing fee and election assessment, and party assessment, if any has been levied, to, the supervisor of elections of the county, or shall qualify by the petition process pursuant to s. 99.095 with the supervisor of elections, at any time after noon of the 1st day for qualifying, which shall be the 71st day prior to the primary election, but not later than noon of the 67th day prior to the date of the primary election.',
);
export const FL_SUPERINTENDENT_WRITE_IN = cite(
  's. 99.061(4)(a), F.S.',
  S99_061,
  'Each person seeking to qualify for election to office as a write-in candidate shall file his or her qualification papers with the respective qualifying officer at any time after noon of the 1st day for qualifying, but not later than noon of the last day of the qualifying period for the office sought.',
);
const NO_PARTY = cite(
  's. 99.0955(1), F.S.',
  S99_0955,
  'Each person seeking to qualify for election as a candidate with no party affiliation shall file his or her qualifying papers and pay the qualifying fee or qualify by the petition process pursuant to s.',
);
const FEE_PARTY = cite(
  's. 99.092(1), F.S.',
  S99_092,
  'The amount of the filing fee is 3 percent of the annual salary of the office. The amount of the election assessment is 1 percent of the annual salary of the office sought. The election assessment shall be transferred to the Elections Commission Trust Fund. The amount of the party assessment is 2 percent of the annual salary.',
);
const FEE_NO_PARTY = cite(
  's. 99.092(1), F.S.; s. 99.0955(2), F.S.',
  S99_092,
  'The amount of the filing fee is 3 percent of the annual salary of the office. The amount of the election assessment is 1 percent of the annual salary of the office sought.',
);
const FEE_WRITE_IN = cite(
  's. 99.092(1), F.S.',
  S99_092,
  'Each person seeking to qualify for nomination or election to any office, except a person seeking to qualify by the petition process pursuant to s. 99.095 and except a person seeking to qualify as a write-in candidate, shall pay a qualifying fee',
);
const PETITION = cite(
  's. 99.095(2)(a), F.S.',
  S99_095,
  'a candidate must obtain the number of signatures of voters in the geographical area represented by the office sought equal to at least 1 percent of the total number of registered voters of that geographical area, as shown by the compilation by the department for the immediately preceding general election.',
);
const PETITION_DUE = cite(
  's. 99.095(3), F.S.',
  S99_095,
  'Each petition must be submitted before noon of the 28th day preceding the first day of the qualifying period for the office sought to the supervisor of elections of the county in which such petition was circulated.',
);
const TREASURER = cite(
  's. 106.021(1)(a), F.S.',
  S106_021,
  'Each person who seeks to qualify for nomination or election to, or retention in, office shall appoint a campaign treasurer and designate a primary campaign depository before qualifying for office.',
);
/** The filing fee, election assessment and party assessment together. */
const PARTY_PERCENT = 6;
/** The filing fee and election assessment of a candidate with no party affiliation. */
const NO_PARTY_PERCENT = 4;

const OPENS_BEFORE_PRIMARY = 71;
const CLOSES_BEFORE_PRIMARY = 67;
const PETITION_BEFORE_QUALIFYING = 28;
const PETITION_PERCENT = 1;
const NOON = '12:00';

/** The parties that nominate at the primary. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`fl schools: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (!IDS.includes(id)) {
    throw new RangeError(`fl schools: unknown ${kind} ${id}`);
  }
}

/** The primary of an even year: the Tuesday eleven weeks before the general election. */
function primaryOf(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -PRIMARY_BEFORE_GENERAL);
}

/** Whether an office of the part is elected in `year`. */
function electedIn(office: OfficeRef, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  if (
    office.schedule === FL_SCHOOL_SUPERINTENDENT ||
    office.trackSet === FL_SCHOOL_SUPERINTENDENT
  ) {
    return year % FOUR_YEARS === 0;
  }
  const keyed = MIAMI_DADE_CYCLES.get(office.templateKey);
  return keyed === undefined || (year - keyed.first) % FOUR_YEARS === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = primaryOf(year);
  const general = novemberElectionDay(year);
  if (office.schedule === FL_SCHOOL_SUPERINTENDENT) {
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
        dateCitation: FL_SUPERINTENDENT_YEARS,
        electsOutright: false,
      },
    ];
  }
  // A majority at the nonpartisan primary elects; otherwise the two leading candidates meet at the
  // general election (D-329). A Miami-Dade area's general cites the document that gives its years.
  const keyed = MIAMI_DADE_CYCLES.get(office.templateKey);
  return [
    {
      date: primary,
      kind: 'primary',
      party: null,
      dateCitation: NONPARTISAN_PRIMARY,
      electsOutright: true,
    },
    {
      date: general,
      kind: 'general',
      party: null,
      dateCitation: keyed?.citation ?? GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

type Period = { readonly opensOn: IsoDate; readonly closesOn: IsoDate };

/** The qualifying period of the primary of `year` (ss. 99.061(2), 105.031(1)). */
function periodOf(year: number): Period {
  const primary = primaryOf(year);
  return {
    opensOn: addDays(primary, -OPENS_BEFORE_PRIMARY),
    closesOn: addDays(primary, -CLOSES_BEFORE_PRIMARY),
  };
}

const BOARD_WHERE = computed('The supervisor of elections of the county', BOARD_OFFICER);

/** A school board candidate's track: `nonpartisan` at the primary, `write_in` for the general. */
function boardTrack(track: 'nonpartisan' | 'write_in', year: number): TrackOut {
  const { opensOn, closesOn } = periodOf(year);
  const nonpartisan = track === 'nonpartisan';
  return {
    track,
    opensOn: computed(opensOn, FL_SCHOOL_BOARD_PERIOD),
    closesOn: computed(closesOn, FL_SCHOOL_BOARD_PERIOD),
    closesTime: computed(NOON, FL_SCHOOL_BOARD_PERIOD),
    petitionOpens: null,
    petitionDue: nonpartisan
      ? computed(addDays(opensOn, -PETITION_BEFORE_QUALIFYING), BOARD_PETITION_DUE)
      : null,
    fee: nonpartisan
      ? computed({ kind: 'percent_of_annual_pay', percent: BOARD_PERCENT }, BOARD_FEE)
      : computed({ kind: 'none' }, BOARD_WRITE_IN_FEE),
    signatures: computed({ kind: 'none' }, nonpartisan ? BOARD_FEE : BOARD_WRITE_IN_FEE),
    alternatives: nonpartisan
      ? [
          {
            kind: 'petition_in_lieu_of_fee',
            signatures: computed(
              { kind: 'percent_of_registered', percent: PETITION_PERCENT },
              BOARD_PETITION,
            ),
          },
        ]
      : [],
    whereToFile: BOARD_WHERE,
    // No section read sets a withdrawal deadline.
    withdrawalDeadline: null,
  };
}

/** A superintendent candidate's track in the county period of the primary of `year`. */
function superintendentTrack(
  track: 'party_primary' | 'independent' | 'write_in',
  year: number,
): TrackOut {
  const { opensOn, closesOn } = periodOf(year);
  const citation = track === 'write_in' ? FL_SUPERINTENDENT_WRITE_IN : FL_SUPERINTENDENT_PERIOD;
  const petition = track !== 'write_in';
  return {
    track,
    opensOn: computed(opensOn, citation),
    closesOn: computed(closesOn, citation),
    closesTime: computed(NOON, citation),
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
        ? writeInOfficer(
            opensOn,
            computed('The supervisor of elections of the county', FL_SUPERINTENDENT_PERIOD),
            computed('The qualifying officer', FL_SUPERINTENDENT_WRITE_IN),
          )
        : computed('The supervisor of elections of the county', FL_SUPERINTENDENT_PERIOD),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = yearOf(contest.date);
  assertServed(year);
  if (!electedIn(office, year)) {
    return [];
  }
  if (office.trackSet === FL_SCHOOL_SUPERINTENDENT) {
    if (contest.kind === 'primary') {
      return [superintendentTrack('party_primary', year)];
    }
    return contest.kind === 'general'
      ? [superintendentTrack('independent', year), superintendentTrack('write_in', year)]
      : [];
  }
  // The general election holds the runoff and the write-in candidates; no paper is filed for it
  // but the write-in candidate's, in the same period.
  if (contest.kind === 'primary') {
    return [boardTrack('nonpartisan', year)];
  }
  return contest.kind === 'general' ? [boardTrack('write_in', year)] : [];
}

// The run plans (PIPE-runplan-format): the generic steps with their generic `when`, anchor and
// form kinds, and register_committee after prepare_declaration, since the campaign treasurer is
// appointed before qualifying (s. 106.021(1)(a)).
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

type Filer = 'party_primary' | 'independent' | 'nonpartisan' | 'write_in';

function runPlanFor(filer: Filer, on: IsoDate): RunPlanTemplate {
  const showBasis = filer === 'nonpartisan' && on >= '2026-12-21';
  const board = filer === 'nonpartisan' || filer === 'write_in';
  const signatures =
    filer === 'write_in' ? null : board ? note(BOARD_PETITION_AFTER_TREASURER) : note(PETITION_DUE);
  const fee =
    filer === 'nonpartisan'
      ? note(BOARD_FEE)
      : filer === 'write_in'
        ? note(BOARD_WRITE_IN_FEE)
        : note(filer === 'party_primary' ? FEE_PARTY : FEE_NO_PARTY);
  const where = board
    ? note(filer === 'write_in' ? BOARD_WRITE_IN : BOARD_OFFICER)
    : note(FL_SUPERINTENDENT_PERIOD);
  return {
    state: STATE,
    validFrom: showBasis ? '2026-12-21' : SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], board ? note(BOARD_ELECTORS) : null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'independent' ? note(NO_PARTY) : null,
      ),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], signatures),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        showBasis
          ? {
              sourceUrl: S105_031,
              ruleCitation:
                's. 105.031(3), F.S. Unless qualifying by petition, check the 3% filing fee and 1% election assessment with the filing officer.',
              quote:
                'The annual salary of the office for purposes of computing the qualifying fee shall be computed by multiplying 12 times the monthly salary authorized for such office as of July 1 immediately preceding the first day of qualifying.',
            }
          : null,
      ),
      step('register_committee', 'always', 'closes_on', ['finance_registration'], note(TREASURER)),
      step('pay_filing_fee', 'fee', 'closes_on', [], fee),
      step('file_paperwork', 'always', 'closes_on', [], where),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < SERVED_FROM) {
    return null;
  }
  if (officeTypeId === 'school-superintendent' && filer === 'write_in')
    return chapter99Plan(on, 'ordinary', filer);
  if (officeTypeId === 'school-board' && (filer === 'nonpartisan' || filer === 'write_in')) {
    return with2026Oaths(runPlanFor(filer, on), on, '105');
  }
  if (
    officeTypeId === 'school-superintendent' &&
    (filer === 'party_primary' || filer === 'independent')
  ) {
    return with2026Oaths(runPlanFor(filer, on), on, '99');
  }
  return null;
}

export const flSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: IDS,
  trackSets: IDS,
  runPlanOfficeTypes: FL_SCHOOL_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  // No day is rolled, so the state's holidays are not read (D-330).
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }) => flCountyCertification(contest),
  runPlan,
};
