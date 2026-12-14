// The retention statements of 2026, as the Indiana Election Division's 2026 Election Calendar
// publishes them on its own host (PIPE-rules-fixtures): the appellate judges' and the Lake and St.
// Joseph Superior Court judges' statements with the Secretary of State, and the Marion Superior
// Court judges' statements with the clerk and the Secretary of State.
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_FOURTH_DISTRICT_JUDGE, LAKE_SUPERIOR_JUDGE, inYear } from './offices.ts';
import { MARION_SUPERIOR_JUDGE } from './retention-offices.ts';

const APPELLATE =
  'WEDNESDAY, JULY 15, 2026 CAN DEADLINE, by noon, for a justice of the Indiana supreme court, judge of the Indiana court of appeals, or judge of the Indiana tax court whose term ends in 2026, and who wishes to be retained in office by a retention vote, to file a statement with the secretary of state requesting that the question of retention be placed on the general election ballot.';
const LOCAL =
  "WEDNESDAY, JULY 15, 2026 … DEADLINE for an incumbent Lake County or St. Joseph County superior court judge whose term ends in 2026 to file a statement with the Indiana Secretary of State stating that the judge wishes to have the question of the judge's retention placed on the 2026 general election ballot.";
const MARION_FIRST_DAY =
  'WEDNESDAY, JANUARY 7, 2026 … CAN First day a judge of Marion superior court whose term of office ends on December 31, 2026, may file a statement seeking to be retained in office for another six (6) year term with the Marion County circuit court clerk and the Secretary of State.';
const MARION_LAST_DAY =
  'FRIDAY, FEBRUARY 6, 2026 … CAN DEADLINE, by noon, for a judge of Marion superior court whose term of office ends on December 31, 2026, to file a statement with the Marion County circuit court clerk and the Secretary of State';

const RETENTION = { date: '2026-11-03', kind: 'retention', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title:
      'Indiana Election Division, 2026 Indiana Election Calendar: Election Administrator’s Edition (revised March 2026)',
    url: 'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
  },
  contests: [],
  cases: [
    {
      id: 'in-2026-retention-appeals',
      office: APPEALS_FOURTH_DISTRICT_JUDGE,
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2026-07-15', closesTime: '12:00' }],
      quote: APPELLATE,
    },
    {
      id: 'in-2026-retention-lake',
      office: inYear(LAKE_SUPERIOR_JUDGE, 2026),
      contest: RETENTION,
      expect: [{ track: 'incumbent', closesOn: '2026-07-15', closesTime: '12:00' }],
      quote: LOCAL,
    },
    {
      id: 'in-2026-retention-marion',
      office: inYear(MARION_SUPERIOR_JUDGE, 2026),
      contest: RETENTION,
      expect: [
        { track: 'incumbent', opensOn: '2026-01-07', closesOn: '2026-02-06', closesTime: '12:00' },
      ],
      quote: `${MARION_FIRST_DAY} … ${MARION_LAST_DAY}`,
    },
  ],
};
