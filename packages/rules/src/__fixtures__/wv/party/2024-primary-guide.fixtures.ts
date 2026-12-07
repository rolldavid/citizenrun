// The 2024 primary, a year between committee elections, elects no executive committee: the
// Secretary of State's 2024 Running for Office Guide (January 3, 2024; a Wayback Machine copy of its
// own file, D-955) lists every office the primary elects and no committee seat.
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_COUNTY_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, 2024 Running for Office Guide, January 3, 2024 (web.archive.org capture 20240105204108)',
    url: 'https://sos.wv.gov/FormSearch/Elections/Informational/Running%20for%20Office.pdf',
    retrievedOn: '2026-12-07',
    sha256: '4e9c9fe7b4f68b06d3024ec31b98f0b018a0d87aa2346e31621455ed2a13a1d9',
  },
  contests: [
    {
      id: 'wv-2024-no-executive-committee',
      office: KANAWHA_COUNTY_MEMBER,
      year: 2024,
      expect: [],
      quote:
        'The following nonpartisan offices will be elected in the 2024 Primary Election: • Justice of the Supreme Court • Judge of the Intermediate Court of Appeals • Circuit Court Judge • Family Court Judge • Magistrate • Greater Huntington Parks Board • Board of Education • Conservation District Supervisor • Any vacancy in a non-partisan office that requires a special election.',
    },
  ],
  cases: [],
};
