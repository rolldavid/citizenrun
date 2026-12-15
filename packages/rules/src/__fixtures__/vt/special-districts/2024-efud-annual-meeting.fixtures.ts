// The Edward Farrar Utility District's minutes of its May 2024 annual meeting, at which two
// commissioners for one year and one for three years were elected by Australian ballot.
import type { RulesFixture } from '../../../types.ts';
import { efudMeetingContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Town of Waterbury: Minutes of the Annual Meeting of the Edward Farrar Utility District, May 8, 2024',
    url: 'https://waterburyvt.com/fileadmin/files/Elected_Boards/Water_Sewer_Commiss/2024_Minutes/Minutes_20240508_Annual_Meeting.pdf',
    retrievedOn: '2026-12-15',
    sha256: '5239c53d97e075a1abfc9ac28d23a17c4be1ae0532c4ac863dc3b8aeb3db152d',
  },
  contests: efudMeetingContests(
    2024,
    '2024-05-08',
    'Minutes of the Annual Meeting of the Edward Farrar Utility District Wednesday May 8, 2024',
  ),
  cases: [],
};
