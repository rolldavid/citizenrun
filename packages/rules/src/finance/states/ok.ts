// Oklahoma's campaign-finance reports (PIPE-finance-reports): Ethics Rules 2.100 (quarterly
// reports) and 2.101 (a candidate committee's reports in the election year), filed with the Ethics
// Commission by a candidate for state office. The Ethics Rules are published under Okla. Const.
// art. XXIX and 74 O.S. ch. 62, app.; oscn.net was not read, so the quotes are copied from the
// Commission's 2026 compilation of Oklahoma ethics law on oklahoma.gov. Each `validFrom` is the
// operative date the compilation gives for the rule's last amendment. A candidate for an office
// filled at the general election files no quarterly report after April 30 of the election year
// (Rule 2.101(A)), so the July and October quarterlies fall in odd years only, and the January
// report after the general election is its post-election report. County and municipal candidates
// report under their own Acts, which are not modeled here.
import type { Citation, IsoDate } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const COMPILATION =
  'https://oklahoma.gov/content/dam/ok/en/ethics/documents/resources/laws/EthicsCommissionCompilationRules.pdf';

function cite(rule: string, quote: string, validFrom: IsoDate): Citation {
  return {
    citation: `Okla. Ethics Rule ${rule}`,
    sourceUrl: COMPILATION,
    quote,
    validFrom,
    validTo: null,
  };
}

const RULE_2_100 = '2015-05-22';
const RULE_2_101 = '2018-05-03';

const common = {
  appliesTo: { levels: ['state'], officeTypeIds: null },
  filedWith: 'state_agency',
  agencyName: 'Oklahoma Ethics Commission',
  weekend: 'none',
} as const;

function quarterly(
  id: string,
  name: string,
  month: number,
  day: number,
  years: 'every' | 'even' | 'odd',
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: null,
    calendar: { month, day, years },
    citation,
  };
}

function preElection(
  id: string,
  name: string,
  kind: 'primary' | 'primary_runoff' | 'general',
  citation: Citation,
): FinanceReportRule {
  return {
    ...common,
    id,
    name,
    anchor: 'election',
    electionKinds: [kind],
    dueOffsetDays: -8,
    periodEndOffsetDays: -15,
    calendar: null,
    citation,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  quarterly(
    'ok_quarter_1',
    '1st Quarter Contributions and Expenditures Report',
    4,
    30,
    'every',
    cite(
      '2.100(2)',
      '2. no earlier than April 1 nor later than April 30 for the period beginning January 1 and ending March 31 of the same year;',
      RULE_2_100,
    ),
  ),
  quarterly(
    'ok_quarter_2',
    '2nd Quarter Contributions and Expenditures Report',
    7,
    31,
    'odd',
    cite(
      '2.100(3)',
      '3. no earlier than July 1 nor later than July 31 for the period beginning April 1 and ending June 30 of the same year and',
      RULE_2_100,
    ),
  ),
  quarterly(
    'ok_quarter_3',
    '3rd Quarter Contributions and Expenditures Report',
    10,
    31,
    'odd',
    cite(
      '2.100(4)',
      '4. no earlier than October 1 nor later than October 31 for the period beginning July 1 and ending September 30 of the same year.',
      RULE_2_100,
    ),
  ),
  quarterly(
    'ok_quarter_4',
    '4th Quarter Contributions and Expenditures Report',
    1,
    31,
    'even',
    cite(
      '2.100(1)',
      '1. no earlier than January 1 nor later than January 31 for the period beginning October 1 and ending December 31 of the immediately preceding year;',
      RULE_2_100,
    ),
  ),
  quarterly(
    'ok_post_general',
    'Post-General Contributions and Expenditures Report',
    1,
    31,
    'odd',
    cite(
      '2.101(A)',
      'Such candidate committee shall file a post-election Report of Contributions and Expenditures no earlier than January 1 nor later than January 31 of the year following the general election for the period beginning the day after the last day of the general election pre-election reporting period and ending December 31 of the immediately preceding year.',
      RULE_2_101,
    ),
  ),
  preElection(
    'ok_pre_primary',
    'Pre-Primary Contributions and Expenditures Report',
    'primary',
    cite(
      '2.101(A)(1)',
      '1. no earlier than fourteen (14) days nor later than eight (8) days before the primary election for the period beginning April 1 and ending fifteen (15) days before the primary election;',
      RULE_2_101,
    ),
  ),
  preElection(
    'ok_pre_runoff_primary',
    'Pre-Runoff Primary Contributions and Expenditures Report',
    'primary_runoff',
    cite(
      '2.101(A)(2)',
      '2. no earlier than fourteen (14) days nor later than eight (8) days before the runoff primary election for the period beginning fourteen (14) days before the primary election and ending fifteen (15) days before the runoff primary election;',
      RULE_2_101,
    ),
  ),
  preElection(
    'ok_pre_general',
    'Pre-General Contributions and Expenditures Report',
    'general',
    cite(
      '2.101(A)(3)',
      '3. no earlier than fourteen (14) days nor later than eight (8) days before the general election for the period beginning fourteen (14) days before the runoff primary election and ending fifteen (15) days before the general election.',
      RULE_2_101,
    ),
  ),
];
