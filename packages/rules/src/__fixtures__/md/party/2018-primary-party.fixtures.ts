// The central committee members at the June 26, 2018 gubernatorial primary, from the State Board of
// Elections' 2018 calendar.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2018,
  CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
  CENTRAL_COMMITTEE_MEMBER,
} from './offices.ts';

const PRIMARY =
  'Tuesday, June 26, 2018 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Last Tuesday in June. EL § 8-201(a)(2)(i)';
const DEADLINE =
  'Tuesday, February 27, 2018 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1)';
const CONTEST = { date: '2018-06-26', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2018,
  contests: [
    {
      id: 'md-2018-central-committee-contests',
      office: CENTRAL_COMMITTEE_MEMBER,
      year: 2018,
      expect: [CONTEST],
      quote: PRIMARY,
    },
    {
      id: 'md-2018-carroll-republican-central-committee-contests',
      office: CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
      year: 2018,
      expect: [CONTEST],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'md-2018-primary-centralCommitteeMember',
      office: CENTRAL_COMMITTEE_MEMBER,
      contest: CONTEST,
      expect: [{ track: 'party_primary', closesOn: '2018-02-27', closesTime: '21:00' }],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
