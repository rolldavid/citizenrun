// The City and Borough of Juneau's October 6, 2026 regular election, on AS 29.26.040's day, as the
// Municipal Clerk's candidate toolkit publishes it (PIPE-rules-fixtures rule 6). Juneau's filing
// period is set by its own code, which was not read, so no case is fixtured.
import type { RulesFixture } from '../../../types.ts';
import { JUNEAU_ASSEMBLY } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'City and Borough of Juneau, How to Run for Local Office, 2026 toolkit',
    url: 'https://juneau.org/wp-content/uploads/2026/05/2026-HtRfLO-Toolkit.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'bed1ba38b24545f8326e8fa1e8662f0ab272f736dea63687b48a3db2643e0673',
  },
  contests: [
    {
      id: 'ak-2026-juneau-assembly-contests',
      office: JUNEAU_ASSEMBLY,
      year: 2026,
      expect: [{ date: '2026-10-06', kind: 'general', party: null }],
      quote: 'Quick Reference Dates for October 6, 2026 CBJ Regular Election',
    },
  ],
  cases: [],
};
