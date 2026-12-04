// The precinct committee seats and state convention delegates at the June 4, 2024 primary, from the
// Secretary of State's 2024 election calendar.
import type { RulesFixture } from '../../../types.ts';
import { CONVENTION_DELEGATE, PRECINCT_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = 'June 4 PRIMARY ELECTION DAY';
const STATEMENT =
  'March 26 … Last day nominees for party precinct committeeman and committeewoman may file statement of candidacy with the county auditor. (ARSD 05:02:08:45, SDCL 12-5-4)';
const PETITION =
  'March 26 … Last day to file primary election nominating petitions. Registered mail postmarked by the deadline accepted. (SDCL 12-6-4)';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2024 South Dakota Election Calendar (last updated 9/06/2024)',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
  },
  contests: [
    {
      id: 'sd-2024-precinct-committee-contests',
      office: PRECINCT_COMMITTEE_MEMBER,
      year: 2024,
      expect: [{ date: '2024-06-04', kind: 'primary', party: 'republican' }],
      quote: PRIMARY,
    },
    {
      id: 'sd-2024-convention-delegate-contests',
      office: CONVENTION_DELEGATE,
      year: 2024,
      expect: [{ date: '2024-06-04', kind: 'primary', party: 'republican' }],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'sd-2024-primary-precinctCommitteeMember',
      office: PRECINCT_COMMITTEE_MEMBER,
      contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: null, closesOn: '2024-03-26', closesTime: null }],
      quote: `${STATEMENT} … ${PRIMARY}`,
    },
    {
      id: 'sd-2024-primary-conventionDelegate',
      office: CONVENTION_DELEGATE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2024-03-26', petitionDue: '2024-03-26' }],
      quote: `${PETITION} … ${PRIMARY}`,
    },
  ],
};
