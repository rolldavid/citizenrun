// Maryland's campaign-finance reports, Election Law § 13-309 (PIPE-finance-reports). Quotes are
// copied from the section on the General Assembly's site. Candidates for state and county office
// file with the State Board of Elections. Each date is a weekday counted from a Tuesday election, so
// no rule rolls. The section states no reporting period, so no rule has a period end; the State
// Board's schedule records them.
//
// Left out, because a fixed day or a fixed offset cannot state them: the annual report on the
// fourth Wednesday in January (b)(2); the spring report on the third Tuesday in April (a)(1); the
// pre-general report on the last Tuesday in August (a)(4), which is 70 days before the general
// election except when the general falls on November 2, when it is 63. The central committee report
// of (d)(1) is a party office's.
import type { Citation } from '../../types.ts';
import type { FinanceReportRule } from '../types.ts';

const ELECTION_LAW_13_309 =
  'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gel&section=13-309&enactments=false';
// The State Board's 2026 schedule shows these four reports; the section was amended in 2026
// (the January report moved from the third to the fourth Wednesday).
const VALID_FROM = '2026-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: ELECTION_LAW_13_309, quote, validFrom: VALID_FROM, validTo: null };
}

const common = {
  appliesTo: { levels: ['state', 'county'], officeTypeIds: null },
  weekend: 'none',
  filedWith: 'state_agency',
  agencyName: 'Maryland State Board of Elections',
  anchor: 'election',
  periodEndOffsetDays: null,
  calendar: null,
} as const;

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  {
    ...common,
    id: 'md_pre_primary_1',
    name: 'Pre-Primary Report 1',
    electionKinds: ['primary'],
    // The fifth Tuesday before a Tuesday primary.
    dueOffsetDays: -35,
    citation: cite(
      'Md. Code, Election Law § 13-309(a)(2)',
      '(2) except for a ballot issue committee, on or before the fifth Tuesday immediately preceding each primary election;',
    ),
  },
  {
    ...common,
    id: 'md_pre_primary_2',
    name: 'Pre-Primary Report 2',
    electionKinds: ['primary'],
    // The second Friday before a Tuesday primary.
    dueOffsetDays: -11,
    citation: cite(
      'Md. Code, Election Law § 13-309(a)(3)',
      '(3) except for a ballot issue committee, on or before the second Friday immediately preceding a primary election;',
    ),
  },
  {
    ...common,
    id: 'md_pre_general_2',
    name: 'Pre-General Report 2',
    electionKinds: ['general'],
    dueOffsetDays: -11,
    citation: cite(
      'Md. Code, Election Law § 13-309(a)(6)',
      '(6) on or before the second Friday immediately preceding a general election; and',
    ),
  },
  {
    ...common,
    id: 'md_post_general',
    name: 'Post-General Report',
    electionKinds: ['general'],
    // The second Tuesday after a Tuesday general election.
    dueOffsetDays: 14,
    citation: cite(
      'Md. Code, Election Law § 13-309(a)(7)',
      '(7) on or before the second Tuesday after a general election.',
    ),
  },
];
