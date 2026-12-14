// The 2022 retention declaration of Utah's justices and judges, as the Lieutenant Governor's notice
// of election publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

const ELECTION =
  'attached is a list of the offices to be filled at the regular general election to be held in the State of Utah on Tuesday, November 8, 2022;';
const PERIOD =
  'the Declaration of Candidacy filing period for justices and judges of a court of record begins Friday, July 1, 2022 and ends at 5:00 p.m., Friday, July 15, 2022;';

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'Utah Lieutenant Governor, Revised Notice of Election, 2022 Regular General Election',
    url: 'https://vote.utah.gov/wp-content/uploads/2022/03/2022-Election-Notice.pdf',
    retrievedOn: '2026-12-04',
    sha256: '43ba84d1dec40bfaf70b67adffcc5dbb86f30dee5b94751a60361cb65f72c5d0',
  },
  contests: [
    {
      id: 'ut-2022-supreme-court-retention-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: ELECTION,
    },
    {
      id: 'ut-2022-district-court-retention-contests',
      office: DISTRICT_COURT_JUDGE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'retention', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'ut-2022-supreme-court-retention-declaration',
      office: SUPREME_COURT_JUSTICE,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: '2022-07-01', closesOn: '2022-07-15' }],
      quote: PERIOD,
    },
    {
      id: 'ut-2022-district-court-retention-declaration',
      office: DISTRICT_COURT_JUDGE,
      contest: { date: '2022-11-08', kind: 'retention', party: null },
      expect: [{ track: 'incumbent', opensOn: '2022-07-01', closesOn: '2022-07-15' }],
      quote: PERIOD,
    },
  ],
};
