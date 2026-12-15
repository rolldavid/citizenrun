// The 2026 handbook: the March 3, 2026 nonpartisan general election, held with the preferential
// primary, and the nonpartisan general runoff with the November 3 general election; the fee period
// from 3:00 p.m. November 3 to 3:00 p.m. on the party filing period's eighth day, November 11,
// Veterans Day, so the deadline moved to Wednesday November 12, 2025 (Ark. Code § 7-1-108);
// petitions circulated from July 20, 2025 and filed by noon September 18, 2025. Positions 3 and 6 of
// the Supreme Court, District 2, Position 1 of the Court of Appeals and 108 circuit divisions were
// on the 2026 ballot.
import type { RulesFixture } from '../../../types.ts';
import { HANDBOOK_2026, judicialYear } from './handbooks.ts';
import {
  CIRCUIT_JUDGE_SIXTH,
  COURT_OF_APPEALS_DISTRICT_2,
  JUSTICE_POSITION_3,
} from './offices.ts';

const DATES =
  '2026 Election Dates March 3, 2026 March 31, 2026 November 3, 2026 December 1, 2026 Preferential Primary (Partisan), Municipal (Partisan) Election; Nonpartisan and Annual School General Election General Primary (Partisan Runoff) Election and Municipal (Partisan) Runoff Election General and Municipal Election; Annual School and Nonpartisan General Runoff Election General Runoff and Municipal Runoff Election';
const FILING =
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the March 3, 2026 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on November 3, 2025 and ends at 3:00 p.m. on November 12, 2025. * A.C.A. §7-1-108 – deadlines falling on a legal holiday … A nonpartisan judicial or prosecutorial candidate seeking election at the March 3, 2026 Nonpartisan General Election and running by means of filing a petition may circulate a petition no earlier than July 20, 2025. … A nonpartisan judicial candidate seeking election at the March 3, 2026 Nonpartisan General Election and running by means of filing a petition must file between noon on September 11, 2025 and noon on September 18, 2025.';

function nonpartisanCase(
  id: string,
  office: RulesFixture['cases'][number]['office'],
): RulesFixture['cases'][number] {
  return {
    id,
    office,
    contest: { date: '2026-03-03', kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: '2025-11-03',
        closesOn: '2025-11-12',
        closesTime: '15:00',
        petitionOpens: '2025-07-20',
        petitionDue: '2025-09-18',
      },
    ],
    quote: FILING,
  };
}

export const fixture: RulesFixture = {
  state: 'AR',
  source: HANDBOOK_2026,
  contests: [
    {
      id: 'ar-2026-supreme-court-position-3-contests',
      office: JUSTICE_POSITION_3,
      year: 2026,
      expect: judicialYear('2026-03-03', '2026-11-03'),
      quote: DATES,
    },
    {
      id: 'ar-2026-court-of-appeals-district-2-contests',
      office: COURT_OF_APPEALS_DISTRICT_2,
      year: 2026,
      expect: judicialYear('2026-03-03', '2026-11-03'),
      quote: DATES,
    },
    {
      id: 'ar-2026-circuit-judge-sixth-contests',
      office: CIRCUIT_JUDGE_SIXTH,
      year: 2026,
      expect: judicialYear('2026-03-03', '2026-11-03'),
      quote: DATES,
    },
  ],
  cases: [
    nonpartisanCase('ar-2026-nonpartisan-circuit-judge-sixth', CIRCUIT_JUDGE_SIXTH),
    nonpartisanCase('ar-2026-nonpartisan-supreme-court-position-3', JUSTICE_POSITION_3),
    nonpartisanCase('ar-2026-nonpartisan-court-of-appeals-district-2', COURT_OF_APPEALS_DISTRICT_2),
  ],
};
