// Statute cases (D-967, D-969): the last day of the 2022 and 2024 declarations of candidacy, worked
// by hand from Iowa Code 46.20. The Secretary of State's 2022 and 2024 election calendars publish
// these dates, but the host answers automated requests with a challenge and no saved copy of either
// is in reach yet, so they are not published fixtures (D-380): each case is marked
// `statute_case: true` and kept apart from IA_COURTS_FIXTURES.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { COURT_OFFICES } from './offices.ts';

const DECLARATION =
  'At least one hundred four days before the judicial election preceding expiration of the initial or regular term of office, a judge of the supreme court, court of appeals, or district court including district associate judges, full-time associate juvenile judges, or full-time associate probate judges, or a clerk of the district court who is required to stand for retention under section 602.1216 may file a declaration of candidacy with the state commissioner of elections';

// The general election of 2022 was Tuesday, November 8, and of 2024 Tuesday, November 5 (39.1);
// 104 days earlier are Wednesday, July 27, 2022 and Wednesday, July 24, 2024.
const YEARS = [
  { year: 2022, general: '2022-11-08', closes: '2022-07-27' },
  { year: 2024, general: '2024-11-05', closes: '2024-07-24' },
] as const;

const CASES: readonly StatuteCase[] = YEARS.flatMap(({ year, general, closes }) =>
  COURT_OFFICES.map(
    (office): StatuteCase => ({
      id: `ia-${String(year)}-statute-${office.templateKey}-declaration-closes`,
      office,
      contest: { date: general, kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: closes }],
      quote: DECLARATION,
      statute_case: true,
    }),
  ),
);

const code: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Iowa Code 2026, section 46.20 (statute cases worked by hand)',
    url: 'https://www.legis.iowa.gov/docs/code/46.20.pdf',
    retrievedOn: '2026-12-08',
    sha256: '6b00b35e0e45c0197bbe5f06e7b398598142878bfae7b06b1202c09e74910f96',
  },
  contests: [],
  cases: CASES,
};

export const IA_COURTS_STATUTE_CASES: readonly RulesFixture[] = [code];
