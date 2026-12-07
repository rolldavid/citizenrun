// The 2022 gubernatorial primary and general election, at which county boards of education are
// nominated and elected: the State Board of Elections' 2022 calendar, whose primary and filing dates
// the Court of Appeals set.
import type { RulesFixture } from '../../../types.ts';
import { MONTGOMERY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2022 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '78091c1f1c2ada5b7cfd85f92c025d8466a390573c9b1459c4482cd654fd256e',
  },
  contests: [
    {
      id: 'md-2022-board-of-education',
      office: MONTGOMERY_BOARD,
      year: 2022,
      expect: [
        { date: '2022-07-19', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        'Primary Election - July 19, 2022 General Election - November 8, 2022 … Tuesday, July 19, 2022 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Order by Court of Appeals … Tuesday, November 8, 2022 7 am to 8 pm General Election Gubernatorial General Election Day.',
    },
  ],
  cases: [
    {
      id: 'md-2022-primary-montgomeryBoardOfEducation',
      office: MONTGOMERY_BOARD,
      contest: { date: '2022-07-19', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-04-15',
          closesTime: '21:00',
          withdrawalDeadline: '2022-04-18',
        },
      ],
      quote:
        'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals Monday, April 18, 2022 COB Withdrawal of Candidacy Deadline to withdraw candidacy. Order by Court of Appeals',
    },
    {
      id: 'md-2022-general-montgomeryBoardOfEducation',
      office: MONTGOMERY_BOARD,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-10-20', closesTime: '17:00' }],
      quote:
        'Thursday, October 20, 2022 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . … Earlier of 7th day preceding the start of early voting (October 20, 2022) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)',
    },
  ],
};
