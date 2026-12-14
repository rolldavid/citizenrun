// Maine's campaign-finance reports, 21-A M.R.S. § 1017 (PIPE-finance-reports). Quotes are copied
// from the section on the Legislature's site. Candidates for Governor and for state or county office
// file with the Commission on Governmental Ethics and Election Practices; municipal candidates file
// with the municipal clerk (subsection 3-A). The section names days and no weekend rule, so no rule
// rolls; the Commission's calendar could not be read.
//
// Left out: the Governor's July 15 and January 15 reports of subsection 2(A), due in every year but
// the gubernatorial one, which a rule's year parity cannot state; the surplus and deficit reports of
// 2(F) and 3-A(E); and the 48-hour reports of 2(D) and 3-A(C).
import type { Citation, ElectionKind } from '../../types.ts';
import type { FinanceAppliesTo, FiledWith, FinanceReportRule } from '../types.ts';

const MRS_21A_1017 = 'https://legislature.maine.gov/statutes/21-A/title21-Asec1017.html';
const COMMISSION = 'Maine Commission on Governmental Ethics and Election Practices';
// Paragraph 3-A(D-1) as amended by PL 2023, c. 273; the other paragraphs quoted are older.
const VALID_FROM = '2024-01-01';
const ELECTIONS: readonly ElectionKind[] = ['primary', 'general', 'special'];

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: MRS_21A_1017, quote, validFrom: VALID_FROM, validTo: null };
}

const GOVERNOR: FinanceAppliesTo = { levels: ['state'], officeTypeIds: ['governor'] };
const LEGISLATURE: FinanceAppliesTo = {
  levels: ['state'],
  officeTypeIds: ['state-senate', 'state-house'],
};
const COUNTY: FinanceAppliesTo = { levels: ['county'], officeTypeIds: null };
const MUNICIPAL: FinanceAppliesTo = { levels: ['local'], officeTypeIds: null };

type Report = {
  readonly id: string;
  readonly name: string;
  readonly dueOffsetDays: number;
  readonly periodEndOffsetDays: number;
  readonly citation: Citation;
};

function electionRule(
  report: Report,
  appliesTo: FinanceAppliesTo,
  filedWith: FiledWith,
  agencyName: string,
): FinanceReportRule {
  return {
    id: report.id,
    name: report.name,
    appliesTo,
    weekend: 'none',
    filedWith,
    agencyName,
    anchor: 'election',
    electionKinds: ELECTIONS,
    dueOffsetDays: report.dueOffsetDays,
    periodEndOffsetDays: report.periodEndOffsetDays,
    calendar: null,
    citation: report.citation,
  };
}

const GOVERNOR_REPORTS: readonly Report[] = [
  {
    id: 'me_governor_42_day_pre_election',
    name: '42-Day Pre-Election Report',
    dueOffsetDays: -42,
    periodEndOffsetDays: -49,
    citation: cite(
      '21-A M.R.S. § 1017(2)(B)',
      'B. Reports must be filed no later than 11:59 p.m. on the 42nd day before the date on which an election is held and must be complete as of the 49th day before that date.',
    ),
  },
  {
    id: 'me_governor_11_day_pre_election',
    name: '11-Day Pre-Election Report',
    dueOffsetDays: -11,
    periodEndOffsetDays: -14,
    citation: cite(
      '21-A M.R.S. § 1017(2)(C)',
      'C. Reports must be filed no later than 11:59 p.m. on the 11th day before the date on which an election is held and must be complete as of the 14th day before that date.',
    ),
  },
  {
    id: 'me_governor_42_day_post_election',
    name: '42-Day Post-Election Report',
    dueOffsetDays: 42,
    periodEndOffsetDays: 35,
    citation: cite(
      '21-A M.R.S. § 1017(2)(E)',
      'E. Reports must be filed no later than 11:59 p.m. on the 42nd day after the date on which an election is held and must be complete for the filing period as of the 35th day after that date.',
    ),
  },
];

const ELEVEN_DAY = cite(
  '21-A M.R.S. § 1017(3-A)(B)',
  'B. Reports must be filed no later than 11:59 p.m. on the 11th day before the date on which an election is held and must be complete as of the 14th day before that date.',
);
const POST_ELECTION = cite(
  '21-A M.R.S. § 1017(3-A)(D)',
  'D. Reports must be filed no later than 11:59 p.m. on the 42nd day after the date on which an election is held and must be complete for the filing period as of the 35th day after that date.',
);
// Certified Clean Election Act candidates do not file it before a primary.
const FORTY_TWO_DAY = cite(
  '21-A M.R.S. § 1017(3-A)(D-1)',
  'D-1. Reports must be filed no later than 11:59 p.m. on the 42nd day before the date on which an election is held and must be complete as of the 49th day before that date, except that this report is not required for candidates for municipal office, unless required by the municipality.',
);
const OFF_YEAR = cite(
  '21-A M.R.S. § 1017(3-A)(A)',
  "A. In any calendar year in which an election for the candidate's particular office is not scheduled, when any candidate or candidate's political committee has received contributions in excess of $500 or made or authorized expenditures in excess of $500, reports must be filed no later than 11:59 p.m. on July 15th of that year and January 15th of the following calendar year.",
);

function otherCandidateReports(prefix: string, municipal: boolean): Report[] {
  const reports: Report[] = [
    {
      id: `${prefix}_11_day_pre_election`,
      name: '11-Day Pre-Election Report',
      dueOffsetDays: -11,
      periodEndOffsetDays: -14,
      citation: ELEVEN_DAY,
    },
    {
      id: `${prefix}_42_day_post_election`,
      name: '42-Day Post-Election Report',
      dueOffsetDays: 42,
      periodEndOffsetDays: 35,
      citation: POST_ELECTION,
    },
  ];
  if (!municipal) {
    reports.push({
      id: `${prefix}_42_day_pre_election`,
      name: '42-Day Pre-Election Report',
      dueOffsetDays: -42,
      periodEndOffsetDays: -49,
      citation: FORTY_TWO_DAY,
    });
  }
  return reports;
}

/**
 * Subsection 3-A(A) for legislators, whose offices are elected every even year: July 15 of the odd
 * year and January 15 of the next, each covering through the end of the month before.
 */
function legislativeOffYear(): FinanceReportRule[] {
  const common = {
    appliesTo: LEGISLATURE,
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: COMMISSION,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -15,
    citation: OFF_YEAR,
  } as const;
  return [
    {
      ...common,
      id: 'me_legislative_july_semiannual',
      name: 'July Semiannual Report',
      calendar: { month: 7, day: 15, years: 'odd' },
    },
    {
      ...common,
      id: 'me_legislative_january_semiannual',
      name: 'January Semiannual Report',
      calendar: { month: 1, day: 15, years: 'even' },
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  ...GOVERNOR_REPORTS.map((r) => electionRule(r, GOVERNOR, 'state_agency', COMMISSION)),
  ...otherCandidateReports('me_legislative', false).map((r) =>
    electionRule(r, LEGISLATURE, 'state_agency', COMMISSION),
  ),
  ...otherCandidateReports('me_county', false).map((r) =>
    electionRule(r, COUNTY, 'state_agency', COMMISSION),
  ),
  ...otherCandidateReports('me_municipal', true).map((r) =>
    electionRule(r, MUNICIPAL, 'local_filing_officer', 'Municipal clerk'),
  ),
  ...legislativeOffYear(),
];
