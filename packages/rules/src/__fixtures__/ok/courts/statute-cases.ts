// Statute cases (D-967, D-969): the filing period and the withdrawal day of the 2030 district court
// elections, worked by hand from 26 O.S. §§ 5-110 and 5-115. District judges and associate district
// judges are elected every four years, so the published calendars in reach that the part serves give
// the rule two years, 2022 and 2026; the 2030 packets are not yet published (D-380), so each case is
// marked `statute_case: true` and kept apart from OK_COURTS_FIXTURES.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_7_OFFICE_5, TULSA_ASSOCIATE_JUDGE } from './offices.ts';

const PERIOD =
  'Declarations of Candidacy provided herein must be filed with the secretary of the appropriate election board no earlier than 8:00 a.m. on the first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday.';

// April 2030 begins on a Monday, so its first Wednesday is April 3 and the Friday after it April 5;
// the second business day after that Friday is Tuesday, April 9 (§ 5-115). The primary is the third
// Tuesday in June, June 18, 2030 (§ 1-102).
const CASES: readonly StatuteCase[] = [DISTRICT_7_OFFICE_5, TULSA_ASSOCIATE_JUDGE].map(
  (office): StatuteCase => ({
    id: `ok-2030-statute-${office.templateKey}-${String(office.countyGeoid)}-primary`,
    office,
    contest: { date: '2030-06-18', kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2030-04-03',
        closesOn: '2030-04-05',
        closesTime: '17:00',
        withdrawalDeadline: '2030-04-09',
      },
    ],
    quote: PERIOD,
    statute_case: true,
  }),
);

const code: RulesFixture = {
  state: 'OK',
  source: {
    title: 'Oklahoma Statutes, Title 26, Elections (statute cases worked by hand)',
    url: 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf',
    retrievedOn: '2026-12-14',
    sha256: '4a6fd1d06be3e459d4630e477ace1253bc4ea28ba7bff56a00321a46fcf85f27',
  },
  contests: [],
  cases: CASES,
};

export const OK_COURTS_STATUTE_CASES: readonly RulesFixture[] = [code];
