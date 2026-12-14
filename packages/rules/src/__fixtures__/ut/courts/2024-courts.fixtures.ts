// The 2024 retention declaration of Utah's justices and judges, as the Lieutenant Governor's notice
// of election publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTION =
  'attached is a list of the offices to be filled at the regular general election to be held in the State of Utah on Tuesday, November 5, 2024;';
const PERIOD =
  'the Declaration of Candidacy filing period for justices and judges of a court of record begins Monday, July 1, 2024 and ends at 5:00 p.m., Monday, July 15, 2024;';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Utah Lieutenant Governor, Notice of Election, 2024 Regular General Election',
    url: 'https://vote.utah.gov/wp-content/uploads/2023/11/2024-Notice-of-Election.pdf',
    retrievedOn: '2026-12-04',
    sha256: '2c834d5ae84e2747647f1dea142b754b3ecfc5abff7db494a5315e1692d71d40',
  },
  contests: [
    {
      id: 'ut-2024-supreme-court-retention-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: ELECTION,
    },
    {
      id: 'ut-2024-district-court-retention-contests',
      office: DISTRICT_COURT_JUDGE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'retention', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ut-2024-supreme-court-retention-declaration',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: '2024-07-01', closesOn: '2024-07-15' }],
      quote: PERIOD,
    },
    {
      id: 'ut-2024-district-court-retention-declaration',
      office: DISTRICT_COURT_JUDGE,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: '2024-07-01', closesOn: '2024-07-15' }],
      quote: PERIOD,
    },
  ],
};
