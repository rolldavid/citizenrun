// Massachusetts's campaign-finance reports, M.G.L. c. 55, §§ 18 and 19 (PIPE-finance-reports).
// Quotes are copied from the sections on the Legislature's site. Candidates who must keep a
// depository account (state and county offices and mayors, § 19(a)) file with the Office of Campaign
// and Political Finance; other city and town candidates file with the city or town clerk
// (§ 18(a)). The sections name days and no weekend rule, so no rule rolls; the Office's calendar
// could not be read.
//
// Left out: city councillors, who keep a depository only in cities of 65,000 or more (§ 19(a)),
// which office types do not tell apart; the final report of a town candidate 30 days after a town
// election (§ 18(a)(1)), which office types do not tell from a city's; the 72-hour reports of
// § 18(i) and § 19(f).
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const MGL_55_18 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter55/Section18';
const MGL_55_19 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter55/Section19';
const OCPF = 'Office of Campaign and Political Finance';
// The sections as read for the 2026 cycle; the Legislature's pages carry no amendment history.
const VALID_FROM = '2026-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

const LEGISLATURE = ['state-senate', 'state-house'] as const;
// Depository candidates other than legislators (§ 19(a), (b)(2)).
const DEPOSITORY_OTHERS = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
  'mayor',
] as const;
const DEPOSITORY: FinanceAppliesTo = {
  levels: ['state', 'county', 'local'],
  officeTypeIds: [...LEGISLATURE, ...DEPOSITORY_OTHERS],
};
const DEPOSITORY_NOT_LEGISLATIVE: FinanceAppliesTo = {
  levels: ['state', 'county', 'local'],
  officeTypeIds: DEPOSITORY_OTHERS,
};
const LEGISLATIVE: FinanceAppliesTo = { levels: ['state'], officeTypeIds: LEGISLATURE };
// City and town offices other than mayor and councillor, which file with the clerk.
const CLERK_FILERS: FinanceAppliesTo = {
  levels: ['local'],
  officeTypeIds: ['school-board', 'city-officer', 'township-board', 'township-officer'],
};

const MONTHLY = cite(
  'M.G.L. c. 55, § 19(b)(2)',
  MGL_55_19,
  "(2) Any candidate or treasurer required to designate a depository, except a candidate or a treasurer of a candidate's committee for nomination or election to the state senate or house of representatives, shall file with the director, by the fifth day of each month, the following information: (i) a list of all contributions of more than $50 deposited as of the last day of the preceding month and since the last statement,",
);
const LEGISLATIVE_SCHEDULE = cite(
  'M.G.L. c. 55, § 19(b)(3)(i)',
  MGL_55_19,
  '(i) on or before: (A) in each odd-numbered year: January 20, complete as to December 31 of the previous year; April 20, complete as to March 31; July 20, complete as to June 30; and October 20, complete as to September 30; (B) in each even-numbered year: January 20, complete as to December 31 of the previous year; April 20, complete as to March 31; July 20, complete as to June 30; the eighth day preceding a primary; and the eighth day preceding a biennial state election.',
);
const YEAR_END = cite(
  'M.G.L. c. 55, § 18(a)(6)',
  MGL_55_18,
  '(6) by all candidates and all political committees, except those candidates seeking election as members of a representative town meeting, or of a city ward or town committee, and non-elected political committees organized on behalf of such candidates, on or before January 20 in each year in which they are not otherwise required to file a report on or before January 20.',
);
const LOCAL_PRE_ELECTION = cite(
  'M.G.L. c. 55, § 18(a)(1)(i)',
  MGL_55_18,
  '(i) the eighth day preceding a city or town preliminary or primary, including a caucus, the eighth day preceding a city or town election,',
);

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** § 19(b)(2): by the fifth of each month, as of the last day of the month before. */
function depositoryMonthly(): FinanceReportRule[] {
  return MONTHS.map((month, i): FinanceReportRule => ({
    id: `ma_depository_report_${month.toLowerCase()}`,
    name: `Depository report (${month})`,
    appliesTo: DEPOSITORY_NOT_LEGISLATIVE,
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: OCPF,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -5,
    calendar: { month: i + 1, day: 5, years: 'every' },
    citation: MONTHLY,
  }));
}

const legislative = {
  appliesTo: LEGISLATIVE,
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: OCPF,
  citation: LEGISLATIVE_SCHEDULE,
} as const;

function legislativeQuarterly(
  id: string,
  name: string,
  month: number,
  years: 'every' | 'odd',
): FinanceReportRule {
  return {
    ...legislative,
    id,
    name,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // Complete as to the last day of the quarter before.
    periodEndOffsetDays: null,
    calendar: { month, day: 20, years },
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  ...depositoryMonthly(),
  {
    id: 'ma_year_end',
    name: 'Year-end report',
    appliesTo: DEPOSITORY,
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: OCPF,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month: 1, day: 20, years: 'every' },
    citation: YEAR_END,
  },
  {
    id: 'ma_year_end_local',
    name: 'Year-end report',
    appliesTo: CLERK_FILERS,
    weekend: 'none',
    filedWith: 'local_filing_officer',
    agencyName: 'City or town clerk',
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month: 1, day: 20, years: 'every' },
    citation: YEAR_END,
  },
  legislativeQuarterly('ma_legislative_april', 'April report', 4, 'every'),
  legislativeQuarterly('ma_legislative_july', 'July report', 7, 'every'),
  legislativeQuarterly('ma_legislative_october', 'October report', 10, 'odd'),
  {
    ...legislative,
    id: 'ma_legislative_pre_primary',
    name: 'Pre-primary report',
    anchor: 'election',
    electionKinds: ['primary'],
    dueOffsetDays: -8,
    // § 19(b)(3)(iii): as of the tenth day before the last day for filing.
    periodEndOffsetDays: -18,
    calendar: null,
  },
  {
    ...legislative,
    id: 'ma_legislative_pre_election',
    name: 'Pre-election report',
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: -8,
    periodEndOffsetDays: -18,
    calendar: null,
  },
  {
    id: 'ma_local_pre_election',
    name: 'Pre-election report',
    appliesTo: CLERK_FILERS,
    weekend: 'none',
    filedWith: 'local_filing_officer',
    agencyName: 'City or town clerk',
    anchor: 'election',
    electionKinds: ['primary', 'general'],
    dueOffsetDays: -8,
    // § 18(d): as of the tenth day before the last day for filing.
    periodEndOffsetDays: -18,
    calendar: null,
    citation: LOCAL_PRE_ELECTION,
  },
];
