// Florida's campaign-finance reports for candidates, § 106.07, Fla. Stat. (PIPE-finance-reports).
// Quotes are copied from the Florida Statutes on www.leg.state.fl.us. Reports are filed with the
// officer before whom the candidate qualifies (106.07(2)(a)1.): the Division of Elections for
// statewide and legislative candidates, the county's supervisor of elections for county offices
// and the school board. Statewide candidates file weekly from the 60th day before the primary and
// daily in the last days before the general (106.07(1)(a)); every other candidate files biweekly
// on Fridays with added reports on the 25th and 11th days before each election (106.07(1)(b)).
// The primary falls 11 weeks before the general (§ 100.061), which fixes where the Fridays after
// the primary fall before the general. Quarterly reports roll off a Saturday, Sunday or legal
// holiday as 106.07(1) says; the Friday and daily reports never move. Offices whose candidates
// qualify with the Division in some circuits and with the supervisor in others (state attorney,
// trial judges) and municipal offices, which hold their own elections, have no rule yet.
import type { Citation, ElectionKind } from '../../types.ts';
import type { FinanceAppliesTo, FiledWith, FinanceReportRule } from '../types.ts';

const SOURCE =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0106/Sections/0106.07.html';
const DIVISION = 'Florida Department of State, Division of Elections';

/** The first year the module serves: the earliest published calendar its fixtures reproduce. */
const SERVED_FROM = '2026-01-01';

const STATEWIDE_TYPES = [
  'governor',
  'attorney-general',
  'state-treasurer',
  'statewide-executive-other',
] as const;
const LEGISLATIVE_TYPES = ['state-senate', 'state-house'] as const;
const SUPERVISOR_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'school-superintendent',
  'school-board',
] as const;

const STATEWIDE: FinanceAppliesTo = { levels: ['state'], officeTypeIds: STATEWIDE_TYPES };
const LEGISLATIVE: FinanceAppliesTo = { levels: ['state'], officeTypeIds: LEGISLATIVE_TYPES };
const DIVISION_FILERS: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: [...STATEWIDE_TYPES, ...LEGISLATIVE_TYPES],
};
const SUPERVISOR_FILERS: FinanceAppliesTo = {
  levels: ['county', 'local'],
  officeTypeIds: SUPERVISOR_TYPES,
};

const QUARTERLY_QUOTE =
  'Except for the third calendar quarter immediately preceding a general election, reports must be filed on the 10th day following the end of each calendar quarter from the time the campaign treasurer is appointed, except that, if the 10th day following the end of a calendar quarter occurs on a Saturday, Sunday, or legal holiday, the report must be filed on the next following day that is not a Saturday, Sunday, or legal holiday.';
const WEEKLY_QUOTE =
  '(a) A statewide candidate or a political committee required to file reports with the division must file reports: 1. On the 60th day immediately preceding the primary election, and each week thereafter, with the last weekly report being filed on the 4th day immediately preceding the general election.';
const DAILY_QUOTE =
  '2. On the 10th day immediately preceding the general election, and each day thereafter, with the last daily report being filed the 5th day immediately preceding the general election.';
const BIWEEKLY_QUOTE =
  '(b) Any other candidate or a political committee required to file reports with a filing officer other than the division must file reports on the 60th day immediately preceding the primary election, and biweekly on each Friday thereafter through and including the 4th day immediately preceding the general election, with additional reports due on the 25th and 11th days before the primary election and the general election.';
const PERIOD_QUOTE =
  'Reports other than daily reports must contain information on all previously unreported contributions received and expenditures made as of the preceding Friday, except that the report filed on the Friday immediately preceding the election must contain information on all previously unreported contributions received and expenditures made as of the day preceding that designated due date; daily reports must contain information on all previously unreported contributions received as of the preceding day.';
const PRIMARY_QUOTE =
  'In each year in which a general election is held, a primary election for nomination of candidates of political parties shall be held on the Tuesday 11 weeks prior to the general election.';

function cite(citation: string, ...quotes: string[]): Citation {
  return {
    citation,
    sourceUrl: SOURCE,
    quote: quotes.join(' … '),
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

const QUARTERLY = cite('§ 106.07(1), Fla. Stat.', QUARTERLY_QUOTE);
const WEEKLY = cite('§ 106.07(1)(a)1., (2)(a)1., Fla. Stat.', WEEKLY_QUOTE, PERIOD_QUOTE);
const WEEKLY_AFTER_PRIMARY = cite(
  '§ 106.07(1)(a)1., (2)(a)1., Fla. Stat.; § 100.061, Fla. Stat.',
  WEEKLY_QUOTE,
  PERIOD_QUOTE,
  PRIMARY_QUOTE,
);
const DAILY = cite('§ 106.07(1)(a)2., (2)(a)1., Fla. Stat.', DAILY_QUOTE, PERIOD_QUOTE);
const BIWEEKLY = cite('§ 106.07(1)(b), (2)(a)1., Fla. Stat.', BIWEEKLY_QUOTE, PERIOD_QUOTE);
const BIWEEKLY_AFTER_PRIMARY = cite(
  '§ 106.07(1)(b), (2)(a)1., Fla. Stat.; § 100.061, Fla. Stat.',
  BIWEEKLY_QUOTE,
  PERIOD_QUOTE,
  PRIMARY_QUOTE,
);

type Filer = {
  readonly prefix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
};

const STATEWIDE_FILER: Filer = {
  prefix: 'fl_sw',
  appliesTo: STATEWIDE,
  filedWith: 'state_agency',
  agencyName: DIVISION,
};
const LEGISLATIVE_FILER: Filer = {
  prefix: 'fl_leg',
  appliesTo: LEGISLATIVE,
  filedWith: 'state_agency',
  agencyName: DIVISION,
};
const DIVISION_FILER: Filer = {
  prefix: 'fl',
  appliesTo: DIVISION_FILERS,
  filedWith: 'state_agency',
  agencyName: DIVISION,
};
const SUPERVISOR_FILER: Filer = {
  prefix: 'fl_soe',
  appliesTo: SUPERVISOR_FILERS,
  filedWith: 'local_filing_officer',
  agencyName: null,
};

/**
 * One report dated from an election: due `offset` days from it. The Friday report immediately
 * before an election and the daily reports run to the day before the due date; every other
 * report runs to the Friday before it.
 */
function dated(
  filer: Filer,
  code: string,
  kind: ElectionKind,
  offset: number,
  periodEndFromDue: number,
  citation: Citation,
): FinanceReportRule {
  return {
    id: `${filer.prefix}_${code.toLowerCase()}`,
    name: code,
    appliesTo: filer.appliesTo,
    anchor: 'election',
    electionKinds: [kind],
    dueOffsetDays: offset,
    periodEndOffsetDays: offset + periodEndFromDue,
    calendar: null,
    weekend: 'none',
    filedWith: filer.filedWith,
    agencyName: filer.agencyName,
    citation,
  };
}

function quarterly(
  filer: Filer,
  code: string,
  month: number,
  years: 'every' | 'odd',
): FinanceReportRule {
  return {
    id: `${filer.prefix}_${code.toLowerCase()}`,
    name: code,
    appliesTo: filer.appliesTo,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month, day: 10, years },
    weekend: 'next_business_day',
    filedWith: filer.filedWith,
    agencyName: filer.agencyName,
    citation: QUARTERLY,
  };
}

/** The four quarterly reports; general elections are held every even year, so the third is filed in odd years only. */
function quarterlies(filer: Filer): FinanceReportRule[] {
  return [
    quarterly(filer, 'Q4', 1, 'every'),
    quarterly(filer, 'Q1', 4, 'every'),
    quarterly(filer, 'Q2', 7, 'every'),
    quarterly(filer, 'Q3', 10, 'odd'),
  ];
}

/** The biweekly reports of 106.07(1)(b), with the Division's report codes. */
function biweekly(filer: Filer): FinanceReportRule[] {
  const primary: readonly (readonly [string, number])[] = [
    ['P1', -60],
    ['P2', -46],
    ['P3', -32],
    ['P4', -25],
    ['P5', -18],
    ['P6', -11],
  ];
  const general: readonly (readonly [string, number, Citation])[] = [
    ['G1', -67, BIWEEKLY_AFTER_PRIMARY],
    ['G2', -53, BIWEEKLY_AFTER_PRIMARY],
    ['G3', -39, BIWEEKLY_AFTER_PRIMARY],
    ['G4', -25, BIWEEKLY],
    ['G5', -11, BIWEEKLY],
  ];
  return [
    ...primary.map(([code, offset]) => dated(filer, code, 'primary', offset, -7, BIWEEKLY)),
    dated(filer, 'P7', 'primary', -4, -1, BIWEEKLY),
    ...general.map(([code, offset, citation]) =>
      dated(filer, code, 'general', offset, -7, citation),
    ),
    dated(filer, 'G6', 'general', -4, -1, BIWEEKLY),
  ];
}

/** The weekly and daily reports of 106.07(1)(a), with the Division's report codes. */
function weekly(filer: Filer): FinanceReportRule[] {
  const primary: readonly (readonly [string, number])[] = [
    ['P1', -60],
    ['P1A', -53],
    ['P2', -46],
    ['P2A', -39],
    ['P3', -32],
    ['P4', -25],
    ['P5', -18],
    ['P6', -11],
  ];
  const general: readonly (readonly [string, number])[] = [
    ['G1', -67],
    ['G1A', -60],
    ['G2', -53],
    ['G2A', -46],
    ['G3', -39],
    ['G3A', -32],
    ['G4', -25],
    ['G4A', -18],
    ['G5', -11],
  ];
  const daily = [-10, -9, -8, -7, -6, -5].map((offset, i) =>
    dated(filer, `D${String(i + 1)}`, 'general', offset, -1, DAILY),
  );
  return [
    ...primary.map(([code, offset]) => dated(filer, code, 'primary', offset, -7, WEEKLY)),
    dated(filer, 'P7', 'primary', -4, -1, WEEKLY),
    // The first Friday after the primary.
    dated(filer, 'P7A', 'primary', 3, -7, WEEKLY_AFTER_PRIMARY),
    ...general.map(([code, offset]) =>
      dated(filer, code, 'general', offset, -7, WEEKLY_AFTER_PRIMARY),
    ),
    ...daily,
    dated(filer, 'G6', 'general', -4, -1, WEEKLY),
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  ...quarterlies(DIVISION_FILER),
  ...quarterlies(SUPERVISOR_FILER),
  ...weekly(STATEWIDE_FILER),
  ...biweekly(LEGISLATIVE_FILER),
  ...biweekly(SUPERVISOR_FILER),
];
