// The City and Borough of Juneau's October 1, 2024 regular election, on AS 29.26.040's day, as the
// Municipal Clerk's candidate toolkit publishes it (PIPE-rules-fixtures rule 6). Juneau's filing
// period is set by its own code, which was not read, so no case is fixtured.
import type { RulesFixture } from '../../../types.ts';
import { JUNEAU_ASSEMBLY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'City and Borough of Juneau, How to Run for Local Office, 2024 toolkit',
    url: 'https://juneau.org/wp-content/uploads/2024/04/2024-Full-Toolkit_pagenumbered.pdf',
    retrievedOn: '2026-12-15',
    sha256: '3e1c26700c16a4ee62b01e8ce29c1edea734a212e25a7676f102b0e5eb3d0c70',
  },
  contests: [
    {
      id: 'ak-2024-juneau-assembly-contests',
      office: JUNEAU_ASSEMBLY,
      year: 2024,
      expect: [{ date: '2024-10-01', kind: 'general', party: null }],
      quote: 'Quick Reference Dates for October 1, 2024 CBJ Regular Election',
    },
  ],
  cases: [],
};
