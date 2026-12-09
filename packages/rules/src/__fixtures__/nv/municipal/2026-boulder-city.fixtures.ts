// The Clark County Registrar of Voters' certificate of the offices for the June 9, 2026 Primary
// Election, as the City of Boulder City publishes it: the non-judicial candidate filing period of
// the city offices (NRS 293C.175(2)(b)). It dates the primary only, so it carries the filing case
// and no contest list.
import type { RulesFixture } from '../../../types.ts';
import { BOULDER_CITY_COUNCIL, declarationCase } from './offices.ts';

const PRIMARY = { date: '2026-06-09', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'City of Boulder City, Notice of 2026 Election (Clark County Registrar of Voters)',
    url: 'https://www.bcnv.org/DocumentCenter/View/16052/Notice-of-2026-Election',
    retrievedOn: '2026-12-08',
    sha256: 'b0e14e7aa9813531dfd71544c6b90ddf18474e14b9b3d507b941c5f121cc0cb9',
  },
  contests: [],
  cases: [
    declarationCase(
      'nv-2026-muni-declaration-boulder-city-council',
      BOULDER_CITY_COUNCIL,
      PRIMARY,
      [{ track: 'nonpartisan', opensOn: '2026-03-02', closesOn: '2026-03-13' }],
      'are the offices for which candidates are to be nominated at the Primary Election to held on the 9th day of June 2026, in Clark County, Nevada. Judicial candidate filing will be conducted January 5th through January 16th, 2026. Non-Judicial candidate filing will be conducted March 2nd through March 13th, 2026.',
    ),
  ],
};
