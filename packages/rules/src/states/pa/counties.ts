// Pennsylvania's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county officers, who are elected at the odd-year municipal election and nominated at the
// municipal primary. Commissioners and auditors carry a stagger group from the code's 1955 cycle;
// every other county officer's years follow the terms in office on October 10, 1955, which no free
// source gives county by county, so those offices are elected only on their result-derived cycle
// (D-923, D-942). The salaries the code sets are minimums the county commissioners may raise, so
// the template's `county_pay` is local and this part gives no `countyPay` (D-317).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { paCountyCertification } from '../statutory-certification.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import { PA_COUNTY_FIRST_YEAR } from './cycle-data.ts';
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

export const PA_COUNTY_MUNICIPAL = 'pa_county_municipal';
export const PA_COUNTY_PARTISAN = 'pa_county_partisan';
export const PA_COUNTY_ELECTION_BOARD = 'pa_county_election_board';

const STATE = 'PA';

// The General Assembly's official texts, and the Department of State's and the Unified Judicial
// System's own publications.
const ELECTION_CODE = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
const TITLE_1 = 'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/01/01.HTM';
const CALENDAR_2025 =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf';
const COUNTY_CLASSES =
  'https://www.pacourts.us/news-and-statistics/research-and-statistics/dashboard-table-of-contents/resources/WebHelp/General_Information/County_Classes.htm';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2021-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const MUNICIPAL_PRIMARY = cite(
  '25 P.S. § 2754 (Election Code sec. 604)',
  ELECTION_CODE,
  'There shall be a Municipal primary preceding each municipal election which shall be held on the third Tuesday of May in all odd-numbered years. Candidates for all offices to be filled at the ensuing municipal election shall be nominated at the Municipal primary.',
);
const MUNICIPAL_ELECTION = cite(
  '25 P.S. § 2752 (Election Code sec. 602)',
  ELECTION_CODE,
  'The municipal election shall be held biennially on the Tuesday next following the first Monday of November in each odd-numbered year. All judges of courts of record of the various judicial districts and counties, and all county, city, borough, township, ward, school district, poor district and election officers shall be elected at the municipal election.',
);
const PETITION_DATES = cite(
  '25 P.S. § 2868 (Election Code sec. 908)',
  ELECTION_CODE,
  'No nomination petition shall be circulated prior to the thirteenth Tuesday before the primary, and no signature shall be counted unless it bears a date affixed not earlier than the thirteenth Tuesday nor later than the tenth Tuesday prior to the primary.',
);
const PETITION_FILED = cite(
  '25 P.S. § 2873(d) (Election Code sec. 913(d))',
  ELECTION_CODE,
  'All nomination petitions shall be filed on or before the tenth Tuesday prior to the primary.',
);
const COUNTY_BOARD = cite(
  '25 P.S. § 2873(a) (Election Code sec. 913(a))',
  ELECTION_CODE,
  'Nomination petitions in all other cases shall be filed with the county boards of election of the respective counties.',
);
const PETITION_FEE = cite(
  '25 P.S. § 2873(b.1) (Election Code sec. 913(b.1), par. 4)',
  ELECTION_CODE,
  'If for the offices of Senator or Representative in the General Assembly, for any office to be filled by the electors of an entire county, for the office of district councilman in a city of the first class and for any office other than school district office to be filled by the electors of an entire city, the sum of one hundred dollars ($100.00), except as provided in paragraph 4.1.',
);
const ELECTION_BOARD_NO_FEE = cite(
  '25 P.S. § 2873(b.2) (Election Code sec. 913(b.2))',
  ELECTION_CODE,
  'A filing fee shall not be paid for a nomination petition for any public office for which no compensation is provided by law, nor for any nomination petition for any public officer in any borough, town or township nor any party officer except as provided above nor for any nomination petition for judge of election or inspector of elections.',
);
const JUDGE_SIGNATURES = cite(
  '25 P.S. § 2872.1(33) (Election Code sec. 912.1(33))',
  ELECTION_CODE,
  '(33) Office of judge of election: Ten.',
);
const INSPECTOR_SIGNATURES = cite(
  '25 P.S. § 2872.1(34) (Election Code sec. 912.1(34))',
  ELECTION_CODE,
  '(34) Inspector of elections: Five.',
);
const WITHDRAWAL = cite(
  '25 P.S. § 2874 (Election Code sec. 914)',
  ELECTION_CODE,
  'in the office of any county board of elections, not later than the ordinary closing hour of said office on the fifteenth day next succeeding the last day for filing nomination petitions in said office.',
);
const PAPERS_OPEN = cite(
  '25 P.S. § 2913(b) (Election Code sec. 953(b))',
  ELECTION_CODE,
  'No nomination paper shall be circulated prior to the tenth Wednesday prior to the primary',
);
const PAPERS_COUNTY_BOARD = cite(
  '25 P.S. § 2913(a) (Election Code sec. 953(a))',
  ELECTION_CODE,
  'Nomination papers for all other candidates shall be filed with the county boards of elections of the respective counties.',
);
const PAPERS_FEE = cite(
  '25 P.S. § 2914 (Election Code sec. 954)',
  ELECTION_CODE,
  'The same filing fee shall be paid for each candidate nominated by a nomination paper as required in section 913 for the filing of nomination petitions by candidates for nomination to the same office.',
);
const PAPERS_WITHDRAWAL = cite(
  '25 P.S. § 2938(b) (Election Code sec. 978(b))',
  ELECTION_CODE,
  'Such written withdrawals shall be filed with the Secretary of the Commonwealth or the county board of elections, as the case may be, not later than the ordinary closing hour of said office on the seventh day next succeeding the last day for filing nomination papers for said office.',
);
/**
 * The August deadline is the Department of State's: the Code's own text on the General Assembly's
 * site still reads the second Friday after the primary, so the deadline is cited to the
 * Department's calendar, which names the sections (P3's fallback).
 */
const PAPERS_DUE = cite(
  '25 P.S. §§ 2872.2 and 2911 (Election Code secs. 912.2 and 951), as the Department of State’s 2025 Municipal Election Calendar states the deadline',
  CALENDAR_2025,
  'Friday, August 1, 2025 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911.',
);
const NEXT_BUSINESS_DAY = cite(
  '1 Pa.C.S. § 1908',
  TITLE_1,
  'Whenever the last day of any such period shall fall on Saturday or Sunday, or on any day made a legal holiday by the laws of this Commonwealth or of the United States, such day shall be omitted from the computation.',
);

/** The parties whose municipal primaries the county boards hold: the two major parties. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** A county's class, as the Unified Judicial System lists the counties of each class. */
type CountyClass = '1' | '2' | '2A' | '3' | '4' | '5' | '6' | '7' | '8';

/** The counties of each class by county FIPS code, from the courts' county classes page. */
const CLASS_OF: ReadonlyMap<string, CountyClass> = new Map(
  (
    [
      ['1', ['101']],
      ['2', ['003']],
      ['2A', ['017', '045', '091']],
      ['3', ['011', '029', '041', '043', '049', '069', '071', '077', '079', '095', '129', '133']],
      ['4', ['007', '019', '021', '027', '051', '055', '089', '107', '125']],
      ['5', ['001', '013', '073', '075', '081', '085', '097']],
      [
        '6',
        [
          '005',
          '009',
          '015',
          '025',
          '031',
          '033',
          '035',
          '037',
          '039',
          '047',
          '059',
          '061',
          '063',
          '065',
          '083',
          '087',
          '099',
          '103',
          '111',
          '115',
          '117',
          '121',
          '123',
          '127',
        ],
      ],
      ['7', ['067', '109', '119', '131']],
      ['8', ['023', '053', '057', '093', '105', '113']],
    ] as const
  ).flatMap(([cls, codes]) => codes.map((code): [string, CountyClass] => [`42${code}`, cls])),
);
const CLASSES_CITED = cite(
  'Unified Judicial System of Pennsylvania, County Classes',
  COUNTY_CLASSES,
  'The following represents the counties that make up each class, in alphabetical order, as determined by the U.S. Census:',
);

/** Election Code sec. 912.1: the signatures for an office filled by a county's electors at large. */
const SIGNATURES_BY_CLASS: Readonly<
  Record<CountyClass, { count: number; paragraph: string; words: string }>
> = {
  '1': {
    count: 1000,
    paragraph: '(15)',
    words:
      '(15) Public or party offices to be filled by a vote of the electors in counties of the first class at large: One thousand.',
  },
  '2': {
    count: 500,
    paragraph: '(16)',
    words:
      '(16) Public or party offices to be filled by a vote of the electors in counties of the second class at large: Five hundred.',
  },
  '2A': {
    count: 250,
    paragraph: '(18)',
    words:
      '(18) Public or party offices to be filled by a vote of the electors in counties of the second class A at large: Two hundred fifty.',
  },
  '3': {
    count: 250,
    paragraph: '(19)',
    words:
      '(19) Public or party offices to be filled by a vote of the electors in counties of the third class at large: Two hundred fifty.',
  },
  '4': {
    count: 250,
    paragraph: '(20)',
    words:
      '(20) Public or party offices to be filled by a vote of the electors in counties of the fourth class at large: Two hundred fifty.',
  },
  '5': {
    count: 100,
    paragraph: '(24)',
    words:
      '(24) Public or party offices to be filled by a vote of the electors in counties of the fifth class at large: One hundred.',
  },
  '6': {
    count: 100,
    paragraph: '(25)',
    words:
      '(25) Public or party offices to be filled by a vote of the electors in counties of the sixth class at large: One hundred.',
  },
  '7': {
    count: 100,
    paragraph: '(26)',
    words:
      '(26) Public or party offices to be filled by a vote of the electors in counties of the seventh class at large: One hundred.',
  },
  '8': {
    count: 100,
    paragraph: '(27)',
    words:
      '(27) Public or party offices to be filled by a vote of the electors in counties of the eighth class at large: One hundred.',
  },
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`pa counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`pa counties: unknown ${kind} ${id}`);
  }
}

/** The municipal primary of an odd year: the third Tuesday of May (Election Code sec. 604). */
export function municipalPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/**
 * The template keys whose entries carry a stagger group of cited years: the commissioners' and the
 * auditors' 1955 cycle, and Philadelphia's four offices from their notices' years.
 */
const CITED_CYCLE_KEYS: ReadonlySet<string> = new Set([
  'county-commissioners',
  'sixth-seventh-class-auditors-a',
  'sixth-seventh-class-auditors-b',
  'eighth-class-auditors',
  'judge-of-elections',
  'inspector-of-elections',
  'philadelphia-district-attorney',
  'philadelphia-sheriff',
  'philadelphia-register-of-wills',
  'philadelphia-city-commissioners',
  'philadelphia-judge-of-elections',
  'philadelphia-inspector-of-elections',
]);

const JUDGE_KEYS: ReadonlySet<string> = new Set([
  'judge-of-elections',
  'philadelphia-judge-of-elections',
]);
const INSPECTOR_KEYS: ReadonlySet<string> = new Set([
  'inspector-of-elections',
  'philadelphia-inspector-of-elections',
]);

/**
 * An office whose entry carries a stagger group of cited years is elected in the years its group
 * gives, so the part answers every municipal year for it and the group picks the years (an at-large
 * office reaches the rules with no stagger group of its own); any other office is elected only on
 * its result-derived cycle (D-923).
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, [PA_COUNTY_MUNICIPAL], 'schedule');
  if (year % 2 === 0) {
    return [];
  }
  if (office.staggerGroup === null && !CITED_CYCLE_KEYS.has(office.templateKey)) {
    const first =
      office.jurisdictionKey != null
        ? PA_COUNTY_FIRST_YEAR.get(`${office.jurisdictionKey}|${office.templateKey}`)
        : undefined;
    if (first !== undefined) {
      if ((year - first) % 4 !== 0) {
        return [];
      }
    } else {
      const cycle = cycleOf(office, undefined);
      if (cycle === undefined || !inCycle(cycle, year)) {
        return [];
      }
    }
  }
  const primary = municipalPrimary(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: MUNICIPAL_PRIMARY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: MUNICIPAL_ELECTION,
      electsOutright: false,
    },
  ];
}

/** The signatures a county-wide party candidate needs, by the county's class; null off the table. */
function partySignatures(countyGeoid: string | null): Computed<SignatureRule> | null {
  const cls = countyGeoid === null ? undefined : CLASS_OF.get(countyGeoid);
  if (cls === undefined) {
    return null;
  }
  const row = SIGNATURES_BY_CLASS[cls];
  return computed(
    { kind: 'fixed', count: row.count } as const,
    cite(
      `25 P.S. § 2872.1${row.paragraph} (Election Code sec. 912.1${row.paragraph})`,
      ELECTION_CODE,
      row.words,
    ),
  );
}

/** The class the courts' page gives a county, with its citation; null for a county it lists in none. */
export function countyClass(countyGeoid: string): Computed<CountyClass> | null {
  const cls = CLASS_OF.get(countyGeoid);
  return cls === undefined ? null : computed(cls, CLASSES_CITED);
}

/** The party candidate's petition window: the thirteenth to the tenth Tuesday before the primary. */
function partyPrimaryTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const opens = daysBefore(primary, 13 * 7);
  const due = daysBefore(primary, 10 * 7);
  const isElectionBoard = office.trackSet === PA_COUNTY_ELECTION_BOARD;
  const signatures: Computed<SignatureRule> | null = isElectionBoard
    ? JUDGE_KEYS.has(office.templateKey)
      ? computed({ kind: 'fixed', count: 10 } as const, JUDGE_SIGNATURES)
      : INSPECTOR_KEYS.has(office.templateKey)
        ? computed({ kind: 'fixed', count: 5 } as const, INSPECTOR_SIGNATURES)
        : null
    : partySignatures(office.countyGeoid);
  return {
    track: 'party_primary',
    opensOn: computed(opens, PETITION_DATES),
    closesOn: computed(due, PETITION_FILED),
    closesTime: null,
    petitionOpens: computed(opens, PETITION_DATES),
    petitionDue: computed(due, PETITION_DATES),
    fee: isElectionBoard
      ? computed({ kind: 'none' } as const, ELECTION_BOARD_NO_FEE)
      : computed({ kind: 'fixed', cents: 10_000 } as const, PETITION_FEE),
    signatures,
    alternatives: [],
    whereToFile: computed('the county board of elections', COUNTY_BOARD),
    withdrawalDeadline: computed(addDays(due, 15), WITHDRAWAL),
  };
}

/**
 * The independent or minor-party candidate's nomination papers: from the tenth Wednesday before the
 * primary to August 1, moved to the next business day when August 1 is not one (1 Pa.C.S. § 1908).
 */
function independentTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const opens = daysBefore(municipalPrimary(year), 10 * 7 - 1);
  const unrolled: IsoDate = `${String(year)}-08-01`;
  const due = roll(unrolled, 'next_business_day', holidays(year));
  const dueCitation = due === unrolled ? PAPERS_DUE : NEXT_BUSINESS_DAY;
  const unrolledWithdrawal = addDays(due, 7);
  const withdrawal = roll(unrolledWithdrawal, 'next_business_day', holidays(year));
  const isElectionBoard = office.trackSet === PA_COUNTY_ELECTION_BOARD;
  return {
    track: 'independent',
    opensOn: computed(opens, PAPERS_OPEN),
    closesOn: computed(due, dueCitation),
    closesTime: null,
    petitionOpens: computed(opens, PAPERS_OPEN),
    petitionDue: computed(due, dueCitation),
    fee: isElectionBoard
      ? computed({ kind: 'none' } as const, ELECTION_BOARD_NO_FEE)
      : computed({ kind: 'fixed', cents: 10_000 } as const, PAPERS_FEE),
    // Election Code sec. 951(b): two per cent of the largest vote for an officer in the district,
    // a base no signature rule kind expresses, so the count is not given.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county board of elections', PAPERS_COUNTY_BOARD),
    withdrawalDeadline: computed(
      withdrawal,
      withdrawal === unrolledWithdrawal ? PAPERS_WITHDRAWAL : NEXT_BUSINESS_DAY,
    ),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, [PA_COUNTY_PARTISAN, PA_COUNTY_ELECTION_BOARD], 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (year % 2 === 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, municipalPrimary(year))];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, year, holidays)];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and form
// kinds. The party candidate's petition and the independent candidate's nomination paper each
// carry the signatures, so the signature step keeps its petition_due anchor; the notes quote the
// rule that sets each step's date.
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

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const party = filer === 'party_primary';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], party ? note(MUNICIPAL_PRIMARY) : null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(party ? PETITION_DATES : PAPERS_OPEN),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(party ? PETITION_FEE : PAPERS_FEE)),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(party ? COUNTY_BOARD : PAPERS_COUNTY_BOARD),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const PA_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'sheriff',
  'district-attorney',
  'county-treasurer',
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
    !(PA_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const paCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [PA_COUNTY_MUNICIPAL],
  trackSets: [PA_COUNTY_PARTISAN, PA_COUNTY_ELECTION_BOARD],
  runPlanOfficeTypes: PA_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => paCountyCertification(contest),
  runPlan,
};
