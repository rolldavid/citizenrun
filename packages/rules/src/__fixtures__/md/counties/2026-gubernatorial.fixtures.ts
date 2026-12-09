// The 2026 calendar: the certificate of candidacy at 9 p.m. on the last Tuesday in February and the
// withdrawal ten days later, the primary on the fourth Tuesday in June, the petition certificate on
// the first Monday in August and the write-in certificate on the seventh day before early voting.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { GUBERNATORIAL_OFFICES, electedYear } from './offices.ts';

const DATES =
  'Tuesday, June 23, 2026 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. 4th Tuesday in June. Tuesday, November 03, 2026 7 am to 8 pm General Election Gubernatorial General Election Day. Tuesday after the first Monday in November.';
const FILING =
  'Tuesday, February 24, 2026 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy. Last Tuesday in February in the year in which the primary election will be held. Friday, March 06, 2026 COB Withdrawal of Candidacy Deadline for a candidate to withdraw his or her candidacy before the primary election. Within 10 days after the deadline to file a Certificate of Candidacy.';
const PETITION =
  'Monday, August 03, 2026 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const WRITE_IN =
  'Thursday, October 15, 2026 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy.';

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2026,
  contests: GUBERNATORIAL_OFFICES.map((office) => ({
    id: `md-2026-contests-${office.templateKey}`,
    office,
    year: 2026,
    expect: electedYear('2026-06-23', '2026-11-03'),
    quote: DATES,
  })),
  cases: GUBERNATORIAL_OFFICES.flatMap((office) => [
    {
      id: `md-2026-primary-${office.templateKey}`,
      office,
      contest: { date: '2026-06-23', kind: 'primary', party: 'republican' } as const,
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-02-24',
          closesTime: '21:00',
          withdrawalDeadline: '2026-03-06',
        },
      ],
      quote: FILING,
    },
    {
      id: `md-2026-general-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent',
          closesOn: '2026-08-03',
          petitionDue: '2026-08-03',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2026-10-15', closesTime: '17:00' },
      ],
      quote: `${PETITION} ${WRITE_IN}`,
    },
  ]),
};
