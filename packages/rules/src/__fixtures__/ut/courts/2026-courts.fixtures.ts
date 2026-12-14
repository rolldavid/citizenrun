// The 2026 retention declaration of Utah's justices and judges, as the Lieutenant Governor's notice
// of election publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTION =
  'attached is a list of the offices to be filled at the regular general election to be held in the State of Utah on Tuesday, November 3, 2026;';
const PERIOD =
  'the Declaration of Candidacy filing period for justices and judges of a court of record begins Wednesday, July 1, 2026 and ends at 5:00 p.m., Wednesday, July 15, 2026;';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Utah Lieutenant Governor, Notice of Election, 2026 Regular General Election',
    url: 'https://vote.utah.gov/wp-content/uploads/2025/11/2026-Notice-of-Election.pdf',
    retrievedOn: '2026-12-04',
    sha256: '5e0bb63570aa68bc97807fdd2227518f5be2473e8cac021fe6373e0aceeadb6d',
  },
  contests: [
    {
      id: 'ut-2026-supreme-court-retention-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: ELECTION,
    },
    {
      id: 'ut-2026-district-court-retention-contests',
      office: DISTRICT_COURT_JUDGE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'retention', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ut-2026-supreme-court-retention-declaration',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: '2026-07-01', closesOn: '2026-07-15' }],
      quote: PERIOD,
    },
    {
      id: 'ut-2026-district-court-retention-declaration',
      office: DISTRICT_COURT_JUDGE,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: '2026-07-01', closesOn: '2026-07-15' }],
      quote: PERIOD,
    },
  ],
};
