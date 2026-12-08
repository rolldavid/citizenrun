// The central committee members at the June 23, 2026 gubernatorial primary, from the State Board of
// Elections' 2026 calendar.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2026,
  CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
  CENTRAL_COMMITTEE_MEMBER,
} from './offices.ts';

const PRIMARY =
  'Tuesday, June 23, 2026 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. 4th Tuesday in June. EL § 8-201(a)(2)(i)';
const DEADLINE =
  'Tuesday, February 24, 2026 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy. Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1)';
const CONTEST = { date: '2026-06-23', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'md-2026-central-committee-contests',
      office: CENTRAL_COMMITTEE_MEMBER,
      year: 2026,
      expect: [CONTEST],
      quote: PRIMARY,
    },
    {
      id: 'md-2026-carroll-republican-central-committee-contests',
      office: CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
      year: 2026,
      expect: [CONTEST],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'md-2026-primary-centralCommitteeMember',
      office: CENTRAL_COMMITTEE_MEMBER,
      contest: CONTEST,
      expect: [{ track: 'party_primary', closesOn: '2026-02-24', closesTime: '21:00' }],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
    {
      id: 'md-2026-primary-carrollRepublicanCentralCommittee',
      office: CARROLL_REPUBLICAN_CENTRAL_COMMITTEE,
      contest: CONTEST,
      expect: [{ track: 'party_primary', closesOn: '2026-02-24', closesTime: '21:00' }],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
