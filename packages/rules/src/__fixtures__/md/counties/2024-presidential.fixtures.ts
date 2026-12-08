// The 2024 calendar, for Cecil County's executive on the presidential cycle: the primary of May 14,
// 2024, the certificate of candidacy on the 95th day before it, the withdrawal deadline moved off
// Presidents' Day to Tuesday, February 20, the petition certificate on the first Monday in August and
// the write-in certificate on the seventh day before early voting.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { CECIL_EXECUTIVE, electedYear } from './offices.ts';

const DATES =
  'Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day. Tuesday, November 5, 2024 7 am to 8 pm General Election Presidential General Election Day.';
const FILING =
  'Friday, February 9, 2024 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy. 95 days before the primary election. Monday, February 19, 2024 Monday, February 19, 2024 Tuesday, February 20, 2024 COB Withdrawal of Candidacy';
const PETITION =
  'Monday, August 5, 2024 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with';
const WRITE_IN =
  'Thursday, October 17, 2024 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy.';

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'md-2024-contests-cecil-county-executive',
      office: CECIL_EXECUTIVE,
      year: 2024,
      expect: electedYear('2024-05-14', '2024-11-05'),
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'md-2024-primary-cecil-county-executive',
      office: CECIL_EXECUTIVE,
      contest: { date: '2024-05-14', kind: 'primary', party: 'republican' } as const,
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-02-09',
          closesTime: '21:00',
          withdrawalDeadline: '2024-02-20',
        },
      ],
      quote: FILING,
    },
    {
      id: 'md-2024-general-cecil-county-executive',
      office: CECIL_EXECUTIVE,
      contest: { date: '2024-11-05', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          closesOn: '2024-08-05',
          petitionDue: '2024-08-05',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2024-10-17', closesTime: '17:00' },
      ],
      quote: `${PETITION} ${WRITE_IN}`,
    },
  ],
};
