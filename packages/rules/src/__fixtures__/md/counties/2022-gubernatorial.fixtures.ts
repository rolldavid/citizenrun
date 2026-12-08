// The 2022 calendar as revised for the Court of Appeals order that moved the primary to July 19,
// 2022: the certificate of candidacy due April 15 and the withdrawal April 18, both one-time dates;
// the petition certificate on the first Monday in August and the write-in certificate on the
// seventh day before early voting.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { GUBERNATORIAL_OFFICES, electedYear } from './offices.ts';

const DATES =
  'Tuesday, July 19, 2022 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Order by Court of Appeals Tuesday, November 8, 2022 7 am to 8 pm General Election Gubernatorial General Election Day.';
const FILING =
  'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals Monday, April 18, 2022 COB Withdrawal of Candidacy Deadline to withdraw candidacy. Order by Court of Appeals';
const PETITION =
  'Monday, August 1, 2022 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with';
const WRITE_IN =
  'Thursday, October 20, 2022 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy.';

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2022,
  contests: GUBERNATORIAL_OFFICES.map((office) => ({
    id: `md-2022-contests-${office.templateKey}`,
    office,
    year: 2022,
    expect: electedYear('2022-07-19', '2022-11-08'),
    quote: DATES,
  })),
  cases: GUBERNATORIAL_OFFICES.flatMap((office) => [
    {
      id: `md-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-07-19', kind: 'primary', party: 'democratic' } as const,
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-04-15',
          closesTime: '21:00',
          withdrawalDeadline: '2022-04-18',
        },
      ],
      quote: FILING,
    },
    {
      id: `md-2022-general-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          closesOn: '2022-08-01',
          petitionDue: '2022-08-01',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2022-10-20', closesTime: '17:00' },
      ],
      quote: `${PETITION} ${WRITE_IN}`,
    },
  ]),
};
