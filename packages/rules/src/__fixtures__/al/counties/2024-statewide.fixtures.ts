// The Secretary of State's 2024 administrative calendar: the primary on the first Tuesday in March
// with the presidential preference primary, the runoff on April 16 and the November general
// election. The declaration of candidacy was due on Friday, November 10, 2023, 116 days before the
// primary, a day the same calendar lists as the Veterans' Day state holiday: the date did not move.
import type { RulesFixture } from '../../../types.ts';
import { SOS_2024, electionYear } from './calendars.ts';
import { filerCases } from './cases.ts';
import { DA_13, SHERIFF } from './offices.ts';

const CONTESTS =
  'Presidential Preference Primary Election - March 5, 2024 Alabama Statewide Primary Election - March 5, 2024 Primary Runoff Election - April 16, 2024 General Election - November 5, 2024';

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOS_2024,
  contests: [
    {
      id: 'al-2024-county-sheriff-contests',
      office: SHERIFF,
      year: 2024,
      expect: electionYear('2024-03-05', '2024-04-16', '2024-11-05'),
      quote: CONTESTS,
    },
    {
      id: 'al-2024-district-attorney-contests',
      office: DA_13,
      year: 2024,
      expect: electionYear('2024-03-05', '2024-04-16', '2024-11-05'),
      quote: CONTESTS,
    },
  ],
  cases: filerCases({
    year: 2024,
    primary: '2024-03-05',
    general: '2024-11-05',
    declaration: '2023-11-10',
    declarationQuote:
      'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5PM; 116 days before the election. [§ 17-13-5(a)] Friday, November 10, 2023',
    petition: '2024-03-05',
    petitionQuote:
      'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5PM on the day of the primary election. (§ 17-9-3) Tuesday, March 5, 2024',
  }),
};
