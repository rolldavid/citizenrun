// Statute cases (D-967, D-969): the last day of the 2022 and 2024 declarations of intent, worked by
// hand from the constitution's own text. The Secretary of State's 2022 and 2024 election calendars
// publish these dates, but the host refuses automated requests and no saved copy of either is in
// reach yet, so they are not published fixtures (D-380): each case is marked
// `statute_case: true` and kept apart from CO_COURTS_FIXTURES.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { COURT_OFFICES } from './offices.ts';

// Colo. Const. art. VI, sec. 25. Three months before the general election is the same numerical day
// of August (C.R.S. 1-1-106(3)); a November election Tuesday less three months is always a Monday.
const WINDOW =
  'shall file with the secretary of state, not more than six months nor less than three months prior to the general election next prior to the expiration of his then term of office, a declaration of his intent to run for another term.';

// The general election of 2022 was Tuesday, November 8, and of 2024 Tuesday, November 5
// (C.R.S. 1-4-201): the last days are Monday, August 8, 2022 and Monday, August 5, 2024.
const YEARS = [
  { year: 2022, general: '2022-11-08', closes: '2022-08-08' },
  { year: 2024, general: '2024-11-05', closes: '2024-08-05' },
] as const;

const CASES: readonly StatuteCase[] = YEARS.flatMap(({ year, general, closes }) =>
  COURT_OFFICES.map(
    (office): StatuteCase => ({
      id: `co-${String(year)}-statute-${office.templateKey}-declaration-closes`,
      office,
      contest: { date: general, kind: 'retention', party: null },
      expect: [{ track: 'incumbent', closesOn: closes }],
      quote: WINDOW,
      statute_case: true,
    }),
  ),
);

const constitution: RulesFixture = {
  state: 'CO',
  source: {
    title:
      'Colorado Revised Statutes 2026, Colorado Constitution, Office of Legislative Legal Services (statute cases worked by hand)',
    url: 'https://olls.info/crs-archive/CRS-2026-CONSTITUTION.htm',
    retrievedOn: '2026-12-07',
    sha256: '090fd9ccd76734ad21b3781f01a5556cfacfce039c21b134af8a0f9d74ff4d98',
  },
  contests: [],
  cases: CASES,
};

export const CO_COURTS_STATUTE_CASES: readonly RulesFixture[] = [constitution];
