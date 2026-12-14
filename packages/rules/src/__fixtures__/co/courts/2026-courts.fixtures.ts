// The 2026 declaration of intent of Colorado's justices and judges, as the Secretary of State's 2026
// Election Calendar publishes it (PIPE-rules-fixtures). The host refuses automated requests, so the
// copy hashed is the one saved by hand from that page (D-989, D-990).
import type { RulesFixture } from '../../../types.ts';
import { COURT_OFFICES } from './offices.ts';

const ELECTION = 'General Election: November 3, 2026';
const FIRST_DAY =
  '4-May (Monday) First day for judicial candidates to file a declaration of intent to run for another term. (Not more than 6 months, but not less than 3 months before the 2026 General Election) Art. VI, Sect. 25 1-1-106(4)';
const LAST_DAY =
  '3-August (Monday) Last day for judicial candidates to file a Declaration of Intent to run for another term. (Not less than 3 months before the 2026 General Election) Art. VI, Sect. 25';

const GENERAL = { date: '2026-11-03', kind: 'retention', party: null } as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Colorado Secretary of State, 2026 Election Calendar (copy saved by hand on 2026-12-06)',
    url: 'https://www.coloradosos.gov/pubs/elections/calendars/2026ElectionCalendar.pdf',
    retrievedOn: '2026-12-06',
    sha256: '6cb2bd245f1376ebd919218c953d9f4f54a472f9e12ab6bd95924ba8a16042bc',
  },
  contests: COURT_OFFICES.map((office) => ({
    id: `co-2026-${office.templateKey}-retention-contests`,
    office,
    year: 2026,
    expect: [GENERAL],
    quote: ELECTION,
  })),
  cases: COURT_OFFICES.flatMap((office) => [
    {
      id: `co-2026-${office.templateKey}-declaration-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'incumbent', opensOn: '2026-05-04' }],
      quote: FIRST_DAY,
    },
    {
      id: `co-2026-${office.templateKey}-declaration-closes`,
      office,
      contest: GENERAL,
      expect: [{ track: 'incumbent', closesOn: '2026-08-03' }],
      quote: LAST_DAY,
    },
  ]),
};
