// The May 7, 2022 uniform election of the water district boards and the May 1, 2021 election of the
// odd-year drainage districts, from the Secretary of State's Important Election Dates page as it
// stood in January 2022 (a Wayback Machine copy of its own page, capture 20220115232024, D-955: the
// page now carries the 2026 to 2028 dates).
import type { RulesFixture } from '../../../types.ts';
import { MUD_DIRECTORS, ODD_YEAR_DRAINAGE_DIRECTORS } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title:
      'Texas Secretary of State: Important Election Dates (web.archive.org capture 20220115232024)',
    url: 'https://www.sos.texas.gov/elections/voter/important-election-dates.shtml',
    retrievedOn: '2026-12-09',
    sha256: '213a7f0d456d8628dd5dc9935d33ded39f31978ddac12831f6c087ab82d0ca8a',
  },
  contests: [
    {
      id: 'tx-2021-may-odd-drainage-contests',
      office: ODD_YEAR_DRAINAGE_DIRECTORS,
      year: 2021,
      expect: [{ date: '2021-05-01', kind: 'general', party: null }],
      quote: 'May 1, 2021 - Uniform Election Date',
    },
    {
      id: 'tx-2022-may-water-district-contests',
      office: MUD_DIRECTORS,
      year: 2022,
      expect: [{ date: '2022-05-07', kind: 'general', party: null }],
      quote: 'Saturday, May 7, 2022 - Uniform Election Date (Limited)',
    },
  ],
  // The filing dates of 2022 are not a case: the never-roll proof walks from the earliest case's
  // year and reads the holidays of the year before, and Texas's holiday calendar starts in 2022.
  cases: [],
};
