// Illinois's campaign-finance reports, 10 ILCS 5/9-10(b) (PIPE-finance-reports). Quotes are copied
// from the Illinois Compiled Statutes on www.ilga.gov. Every political committee, a candidate's
// committee for a state, county or local office included, files its quarterly reports with the
// State Board of Elections. A deadline on a Saturday, Sunday or holiday moves to the next day that
// is none of them (5 ILCS 70/1.11); holidays come from the compute options.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule } from '../types.ts';

const SOURCE = 'https://www.ilga.gov/Documents/legislation/ilcs/documents/001000050K9-10.htm';
const AGENCY = 'Illinois State Board of Elections';

const APPLIES_TO: FinanceAppliesTo = { levels: ['state', 'county', 'local'], officeTypeIds: null };

// P.A. 102-668, eff. 11-15-21, the section's last amendment.
const QUARTERLY: Citation = {
  citation: '10 ILCS 5/9-10(b); 5 ILCS 70/1.11',
  sourceUrl: SOURCE,
  quote:
    '(b) Every political committee shall file quarterly reports of campaign contributions, expenditures, and independent expenditures. The reports shall cover the period January 1 through March 31, April 1 through June 30, July 1 through September 30, and October 1 through December 31 of each year. A political committee shall file quarterly reports no later than the 15th day of the month following each period. … The time within which any act provided by law is to be done shall be computed by excluding the first day and including the last, unless the last day is Saturday or Sunday or is a holiday as defined or fixed in any statute now or hereafter in force in this State, and then it shall also be excluded.',
  validFrom: '2021-11-15',
  validTo: null,
};

function quarterly(id: string, name: string, month: number): FinanceReportRule {
  return {
    id,
    name,
    appliesTo: APPLIES_TO,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // The period is the calendar quarter before the due date.
    periodEndOffsetDays: null,
    calendar: { month, day: 15, years: 'every' },
    weekend: 'next_business_day',
    filedWith: 'state_agency',
    agencyName: AGENCY,
    citation: QUARTERLY,
  };
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = [
  quarterly('il_quarterly_december', 'December Quarterly Report', 1),
  quarterly('il_quarterly_march', 'March Quarterly Report', 4),
  quarterly('il_quarterly_june', 'June Quarterly Report', 7),
  quarterly('il_quarterly_september', 'September Quarterly Report', 10),
];
