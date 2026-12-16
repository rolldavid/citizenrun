// The Secretary of State's 2022 administrative calendar: the primary on the fourth Tuesday in May,
// its runoff four weeks later and the November general election, with the declaration of candidacy
// due 116 days before the primary and the independent petition on the primary. Elected that year:
// Cullman County's board member of district two, the Bibb County superintendent and the State
// Board of Education's member of district six.
import type { RulesFixture } from '../../../types.ts';
import { SOS_2022, electionYear, filerCases } from './calendars.ts';
import { BIBB_SUPERINTENDENT, CULLMAN_BOARD_2, stateBoard } from './offices.ts';

const CONTESTS =
  'Alabama Statewide Primary Election - May 24, 2022 Primary Runoff Election - June 21, 2022 General Election - November 8, 2022';
const YEAR = electionYear('2022-05-24', '2022-06-21', '2022-11-08');
const DECLARATION_QUOTE =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 28, 2022';
const PETITION_QUOTE =
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. (§ 17-9-3) Tuesday, May 24, 2022';

const filers = (name: string, office: RulesFixture['cases'][number]['office']) =>
  filerCases({
    year: 2022,
    name,
    office,
    primary: '2022-05-24',
    general: '2022-11-08',
    declaration: '2022-01-28',
    declarationQuote: DECLARATION_QUOTE,
    petitionQuote: PETITION_QUOTE,
  });

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOS_2022,
  contests: [
    {
      id: 'al-2022-school-cullmanBoard2-contests',
      office: CULLMAN_BOARD_2,
      year: 2022,
      expect: YEAR,
      quote: CONTESTS,
    },
    {
      id: 'al-2022-school-bibbSuperintendent-contests',
      office: BIBB_SUPERINTENDENT,
      year: 2022,
      expect: YEAR,
      quote: CONTESTS,
    },
    {
      id: 'al-2022-school-stateBoard6-contests',
      office: stateBoard(6),
      year: 2022,
      expect: YEAR,
      quote: CONTESTS,
    },
  ],
  cases: [
    ...filers('cullmanBoard2', CULLMAN_BOARD_2),
    ...filers('bibbSuperintendent', BIBB_SUPERINTENDENT),
    ...filers('stateBoard6', stateBoard(6)),
  ],
};
