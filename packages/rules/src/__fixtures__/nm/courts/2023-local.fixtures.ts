// The Secretary of State's proclamation of the November 7, 2023 regular local election, as the Town of
// Taos posted it: the election day and the filing days of the municipal judges it lists.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_LOCAL_2027, MUNICIPAL_LOCAL_EVERY } from './offices.ts';

const GENERAL = { date: '2023-11-07', kind: 'general', party: null } as const;
const ELECTION_DAY =
  'That a Regular Local Election is called to be held throughout the State of New Mexico and in each county and precinct thereof on November 7, 2023';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'New Mexico Secretary of State: Proclamation, November 7, 2023 Regular Local Election (posted by the Town of Taos)',
    url: 'https://www.taosnm.gov/DocumentCenter/View/3978/Proclamation---November-7-2023-Regular-Local-Election-English',
    retrievedOn: '2026-12-07',
    sha256: '15563ac313033bc1be9d80e6dfede8bd749ffe618ccddaff6e8cac51ad00bd06',
  },
  contests: [
    {
      id: 'nm-2023-municipal-judge-local-2027-elections',
      office: MUNICIPAL_LOCAL_2027,
      year: 2023,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'nm-2023-municipal-judges-local-every-elections',
      office: MUNICIPAL_LOCAL_EVERY,
      year: 2023,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'nm-2023-municipal-judge-declaration',
      office: MUNICIPAL_LOCAL_2027,
      contest: GENERAL,
      expect: [
        { track: 'nonpartisan', opensOn: '2023-08-29', closesOn: '2023-08-29', closesTime: '17:00' },
      ],
      quote:
        'Declaration of Candidacy for the Regular Local Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, August 29, 2023.',
    },
    {
      id: 'nm-2023-municipal-judge-write-in',
      office: MUNICIPAL_LOCAL_2027,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2023-09-05', closesTime: '17:00' }],
      quote:
        'Declaration of Intent to be a Write-in Candidate for the Regular Local Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, September 5, 2023.',
    },
  ],
};
