// The Secretary of State's 2026 administrative calendar: the primary on the Tuesday in May before
// Memorial Day (2025 HB258), its runoff four weeks later and the November general election.
// Elected that year: Cullman County's board member of district two, the Bibb County superintendent
// and the State Board of Education's member of district eight.
import type { RulesFixture } from '../../../types.ts';
import { SOS_2026, electionYear, filerCases } from './calendars.ts';
import { BIBB_SUPERINTENDENT, CULLMAN_BOARD_2, stateBoard } from './offices.ts';

const CONTESTS =
  'Alabama Statewide Primary Election - May 19, 2026 Primary Runoff Election - June 16, 2026 General Election - November 3, 2026';
const YEAR = electionYear('2026-05-19', '2026-06-16', '2026-11-03');
const DECLARATION_QUOTE =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 23, 2026';
const PETITION_QUOTE =
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)] Tuesday, May 19, 2026';

const filers = (name: string, office: RulesFixture['cases'][number]['office']) =>
  filerCases({
    year: 2026,
    name,
    office,
    primary: '2026-05-19',
    general: '2026-11-03',
    declaration: '2026-01-23',
    declarationQuote: DECLARATION_QUOTE,
    petitionQuote: PETITION_QUOTE,
  });

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOS_2026,
  contests: [
    {
      id: 'al-2026-school-cullmanBoard2-contests',
      office: CULLMAN_BOARD_2,
      year: 2026,
      expect: YEAR,
      quote: CONTESTS,
    },
    {
      id: 'al-2026-school-bibbSuperintendent-contests',
      office: BIBB_SUPERINTENDENT,
      year: 2026,
      expect: YEAR,
      quote: CONTESTS,
    },
    {
      id: 'al-2026-school-stateBoard8-contests',
      office: stateBoard(8),
      year: 2026,
      expect: YEAR,
      quote: CONTESTS,
    },
  ],
  cases: [
    ...filers('cullmanBoard2', CULLMAN_BOARD_2),
    ...filers('bibbSuperintendent', BIBB_SUPERINTENDENT),
    ...filers('stateBoard8', stateBoard(8)),
  ],
};
