// The 2026 gubernatorial primary and general election, at which county boards of education are
// nominated and elected: the State Board of Elections' 2026 calendar.
import type { RulesFixture } from '../../../types.ts';
import { MONTGOMERY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2026 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8319b01f12e0c257210bbfde622e209beea4a9e3ce145e6433c3040ec9237ae0',
  },
  contests: [
    {
      id: 'md-2026-board-of-education',
      office: MONTGOMERY_BOARD,
      year: 2026,
      expect: [
        { date: '2026-06-23', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote:
        'Tuesday, June 23, 2026 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. 4th Tuesday in June. EL § 8-201(a)(2)(i) … Tuesday, November 03, 2026 7 am to 8 pm General Election Gubernatorial General Election Day. Tuesday after the first Monday in November.',
    },
  ],
  cases: [
    {
      id: 'md-2026-primary-montgomeryBoardOfEducation',
      office: MONTGOMERY_BOARD,
      contest: { date: '2026-06-23', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-02-24',
          closesTime: '21:00',
          withdrawalDeadline: '2026-03-06',
        },
      ],
      quote:
        'Tuesday, February 24, 2026 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy. Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1) Friday, March 06, 2026 COB Withdrawal of Candidacy Deadline for a candidate to withdraw his or her candidacy before the primary election. Within 10 days after the deadline to file a Certificate of Candidacy. EL § 5-502(a)',
    },
    {
      id: 'md-2026-general-montgomeryBoardOfEducation',
      office: MONTGOMERY_BOARD,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-15', closesTime: '17:00' }],
      quote:
        'Thursday, October 15, 2026 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy. … Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)',
    },
  ],
};
