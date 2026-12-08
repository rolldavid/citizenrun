// The central committee members at the July 19, 2022 gubernatorial primary, from the State Board of
// Elections' 2022 calendar: the primary and the filing deadline are the Court of Appeals' orders.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2022,
  CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
  CENTRAL_COMMITTEE_MEMBER,
} from './offices.ts';

const PRIMARY =
  'Tuesday, July 19, 2022 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Order by Court of Appeals';
const DEADLINE =
  'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals';
const CONTEST = { date: '2022-07-19', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'md-2022-central-committee-contests',
      office: CENTRAL_COMMITTEE_MEMBER,
      year: 2022,
      expect: [CONTEST],
      quote: PRIMARY,
    },
    {
      id: 'md-2022-carroll-republican-central-committee-contests',
      office: CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
      year: 2022,
      expect: [CONTEST],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'md-2022-primary-carrollRepublicanCentralCommittee',
      office: CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
      contest: CONTEST,
      expect: [{ track: 'party_primary', closesOn: '2022-04-15', closesTime: '21:00' }],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
