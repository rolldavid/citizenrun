// The Secretary of State's 2022 administrative calendar: the primary on the fourth Tuesday in May,
// the runoff four weeks later and the November general election. The declaration of candidacy was
// due on Friday, January 28, 116 days before the primary; an independent's petition on the day of the
// primary.
import type { RulesFixture } from '../../../types.ts';
import { SOS_2022, electionYear } from './calendars.ts';
import { filerCases } from './cases.ts';
import { DA_13, SHERIFF } from './offices.ts';

const CONTESTS =
  'Alabama Statewide Primary Election - May 24, 2022 Primary Runoff Election - June 21, 2022 General Election - November 8, 2022';

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOS_2022,
  contests: [
    {
      id: 'al-2022-county-sheriff-contests',
      office: SHERIFF,
      year: 2022,
      expect: electionYear('2022-05-24', '2022-06-21', '2022-11-08'),
      quote: CONTESTS,
    },
    {
      id: 'al-2022-district-attorney-contests',
      office: DA_13,
      year: 2022,
      expect: electionYear('2022-05-24', '2022-06-21', '2022-11-08'),
      quote: CONTESTS,
    },
  ],
  cases: filerCases({
    year: 2022,
    primary: '2022-05-24',
    general: '2022-11-08',
    declaration: '2022-01-28',
    declarationQuote:
      'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 28, 2022',
    petition: '2022-05-24',
    petitionQuote:
      'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. (§ 17-9-3) Tuesday, May 24, 2022',
  }),
};
