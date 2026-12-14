// The retention statements of 2024, as the Indiana Election Division's 2024 Election Calendar
// publishes them on its own host (PIPE-rules-fixtures): the appellate judges' and the Lake and St.
// Joseph Superior Court judges' statements with the Secretary of State, and the Marion Superior
// Court judges' statements with the clerk and the Secretary of State.
import type { RulesFixture } from '../../../types.ts';
import { LAKE_SUPERIOR_JUDGE, SUPREME_COURT_JUSTICE, inYear } from './offices.ts';
import { MARION_SUPERIOR_JUDGE } from './retention-offices.ts';

const APPELLATE =
  'MONDAY, JULY 15, 2024 CAN DEADLINE, by noon, for a justice of the Indiana supreme court, judge of the Indiana court of appeals, or judge of the Indiana tax court whose term ends in 2024, and who wishes to be retained in office by a retention vote, to file a statement with the secretary of state requesting that the question of retention be placed on the general election ballot.';
const LOCAL =
  "MONDAY, JULY 15, 2024 … DEADLINE for an incumbent Lake County or St. Joseph County superior court judge whose term ends in 2024 to file a statement with the Indiana Secretary of State stating that the judge wishes to have the question of the judge's retention placed on the 2024 general election ballot.";
const MARION_FIRST_DAY =
  'WEDNESDAY, JANUARY 10, 2024 … CAN First day a judge of Marion superior court whose term of office ends on December 31, 2024, may file a statement';
const MARION_LAST_DAY =
  'FRIDAY, FEBRUARY 9, 2024 … CAN DEADLINE, by noon, for a judge of Marion superior court whose term of office ends on December 31, 2024, to file a statement with the Marion County circuit court clerk and the Secretary of State';

const RETENTION = { date: '2024-11-05', kind: 'retention', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title:
      'Indiana Election Division, 2024 Indiana Election Calendar: Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
  },
  contests: [],
  cases: [
    {
      id: 'in-2024-retention-supreme',
      office: SUPREME_COURT_JUSTICE,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2024-07-15', closesTime: '12:00' }],
      quote: APPELLATE,
    },
    {
      id: 'in-2024-retention-lake',
      office: inYear(LAKE_SUPERIOR_JUDGE, 2024),
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2024-07-15', closesTime: '12:00' }],
      quote: LOCAL,
    },
    {
      id: 'in-2024-retention-marion',
      office: inYear(MARION_SUPERIOR_JUDGE, 2024),
      contest: RETENTION,
      expect: [
        { track: 'incumbent', opensOn: '2024-01-10', closesOn: '2024-02-09', closesTime: '12:00' },
      ],
      quote: `${MARION_FIRST_DAY} … ${MARION_LAST_DAY}`,
    },
  ],
};
