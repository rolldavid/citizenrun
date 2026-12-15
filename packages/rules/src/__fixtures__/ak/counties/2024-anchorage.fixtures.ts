// The Municipality of Anchorage's April 2, 2024 regular election, as the MOA Elections Team's audit
// report names it (PIPE-rules-fixtures). It states the election's date, not the filing period.
import type { RulesFixture } from '../../../types.ts';
import { ANCHORAGE_ASSEMBLY, ANCHORAGE_MAYOR } from './offices.ts';

const QUOTE = 'Risk Limiting Audit for the April 2, 2024 Regular Municipal Election';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title:
      'Municipality of Anchorage, MOA Elections Team, Risk Limiting Audit for the April 2, 2024 Regular Municipal Election',
    url: 'https://www.muni.org/Documents/Departments/Muncipal%20Clerk/Elections/Results/April%202%202024%20Regular%20Election/RLA%20-%202024%20Regular%20Election%20Report%20from%20MOA%20Elections%20and%20Worksheet.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'b87c541528a56fc7e4dcc28f22e6fa22bcbf1aa8e02df685c558e34f72401b53',
  },
  contests: [ANCHORAGE_ASSEMBLY, ANCHORAGE_MAYOR].map((office) => ({
    id: `ak-2024-${office.templateKey}-contests`,
    office,
    year: 2024,
    expect: [{ date: '2024-04-02', kind: 'general', party: null }],
    quote: QUOTE,
  })),
  cases: [],
};
