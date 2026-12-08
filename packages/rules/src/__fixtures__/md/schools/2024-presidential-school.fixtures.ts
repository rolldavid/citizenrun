// The 2024 presidential primary and general election, at which county boards of education are
// nominated and elected: the State Board of Elections' 2024 calendar (the primary as Chapter 152 of
// the Acts of 2023 moved it).
import type { RulesFixture } from '../../../types.ts';
import { MONTGOMERY_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2024 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
  },
  contests: [
    {
      id: 'md-2024-board-of-education',
      office: MONTGOMERY_BOARD,
      year: 2024,
      expect: [
        { date: '2024-05-14', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote:
        'Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day. … Tuesday, November 5, 2024 7 am to 8 pm General Election Presidential General Election Day. Tuesday after the first Monday in November.',
    },
  ],
  cases: [
    {
      id: 'md-2024-primary-montgomeryBoardOfEducation',
      office: MONTGOMERY_BOARD,
      contest: { date: '2024-05-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-02-09',
          closesTime: '21:00',
          withdrawalDeadline: '2024-02-20',
        },
      ],
      quote:
        'Friday, February 9, 2024 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2) … Monday, February 19, 2024 Monday, February 19, 2024 Tuesday, February 20, 2024 COB Withdrawal of Candidacy Deadline for a candidate to withdraw candidacy before primary election. Within 10 days after the deadline to file a Certificate of Candidacy . EL § 5-502(a)',
    },
    {
      id: 'md-2024-general-montgomeryBoardOfEducation',
      office: MONTGOMERY_BOARD,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-10-17', closesTime: '17:00' }],
      quote:
        'Thursday, October 17, 2024 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . … Earlier of 7th day preceding the start of early voting (October 17, 2024) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)',
    },
  ],
};
