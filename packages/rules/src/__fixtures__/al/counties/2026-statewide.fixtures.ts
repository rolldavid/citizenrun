// The Secretary of State's 2026 administrative calendar: the primary on the Tuesday in May before
// Memorial Day (2025 HB258), the runoff four weeks later and the November general election. The
// declaration of candidacy was due on Friday, January 23, 116 days before the primary; an
// independent's petition on the day of the primary.
import type { RulesFixture } from '../../../types.ts';
import { SOS_2026, electionYear } from './calendars.ts';
import { filerCases } from './cases.ts';
import { DA_13, SHERIFF } from './offices.ts';

const CONTESTS =
  'Alabama Statewide Primary Election - May 19, 2026 Primary Runoff Election - June 16, 2026 General Election - November 3, 2026';

export const fixture: RulesFixture = {
  state: 'AL',
  source: SOS_2026,
  contests: [
    {
      id: 'al-2026-county-sheriff-contests',
      office: SHERIFF,
      year: 2026,
      expect: electionYear('2026-05-19', '2026-06-16', '2026-11-03'),
      quote: CONTESTS,
    },
    {
      id: 'al-2026-district-attorney-contests',
      office: DA_13,
      year: 2026,
      expect: electionYear('2026-05-19', '2026-06-16', '2026-11-03'),
      quote: CONTESTS,
    },
  ],
  cases: filerCases({
    year: 2026,
    primary: '2026-05-19',
    general: '2026-11-03',
    declaration: '2026-01-23',
    declarationQuote:
      'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 23, 2026',
    petition: '2026-05-19',
    petitionQuote:
      'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)] Tuesday, May 19, 2026',
  }),
};
