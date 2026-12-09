// The November 7, 2023 regular local election: the Bernalillo County Clerk's 2023 Regular Local
// Election Proclamation (web.archive.org captures 20231028191716 and 20250209212701 of the same
// bytes; the clerk's host refuses the pipeline). It gives the election date and the hours of the
// write-in filing day that the Santa Fe County Clerk's page lacks, for the soil and water
// conservation districts it calls (Ciudad, Edgewood, Valencia). It states no withdrawal day.
import type { RulesFixture } from '../../../types.ts';
import { CONSERVATION_SUPERVISORS } from './offices.ts';

const ELECTION_DAY =
  'That a Regular Local Election is called to be held throughout the State of New Mexico and in each county and precinct thereof on November 7, 2023; and';
const FILING_DAYS =
  'Declaration of Candidacy for the Regular Local Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, August 29, 2023. Declaration of Intent to be a Write-in Candidate for the Regular Local Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, September 5, 2023.';

const CONTEST = { date: '2023-11-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'Bernalillo County Clerk: 2023 Regular Local Election Proclamation (web.archive.org capture 20250209212701)',
    url: 'https://www.berncoclerk.gov/wp-content/uploads/2023/08/2023-Regular-Local-Election-Proclamation-English.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'd96132445e946a7dbf1244ceda602b673eaa148daf955b90dcc91d3c97bb202b',
  },
  contests: [
    {
      id: 'nm-2023-bernalillo-contests-conservation',
      office: CONSERVATION_SUPERVISORS,
      year: 2023,
      expect: [CONTEST],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'nm-2023-bernalillo-conservation',
      office: CONSERVATION_SUPERVISORS,
      contest: CONTEST,
      expect: [
        { track: 'nonpartisan', opensOn: '2023-08-29', closesOn: '2023-08-29', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2023-09-05', closesOn: '2023-09-05', closesTime: '17:00' },
      ],
      quote: FILING_DAYS,
    },
  ],
};
