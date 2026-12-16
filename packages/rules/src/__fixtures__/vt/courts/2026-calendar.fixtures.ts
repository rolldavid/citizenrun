// The judicial offices' 2026 elections as the Secretary of State's 2026 elections calendar publishes
// them: the county judges' primary of 11 August and general election of 3 November, the justices of
// the peace's general election, and the justices' independent filing days under 2025, No. 70: from
// the fourth Monday in April to the third Monday in July before the primary.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear, generalOnly } from './calendars.ts';
import { COUNTY_JUDGES, JUSTICE_OF_THE_PEACE } from './offices.ts';

const DAYS =
  'August 11 (Tuesday) STATEWIDE PRIMARY ELECTION DAY A primary election shall be held on the second Tuesday in August in each even numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election … November 3 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';
const JP_DAY =
  'except candidates for president and vice president of the United States, their electors, and justices of the peace. … November 3 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';
const JP_INDEPENDENT =
  'April 27, continued Independent Justice of the Peace – First day for candidates to file petitions and consent of candidate form with the town clerk. 17 V.S.A. § 2402(d)(B) … July 20, continued Candidates – Last day for Independent Justices of the Peace to register and submit petitions of nomination. 17 V.S.A. § 2402(d)(1)(B)';

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2026,
  contests: [
    ...COUNTY_JUDGES.map((office) => ({
      id: `vt-2026-contests-${office.templateKey}`,
      office,
      year: 2026,
      expect: electedYear('2026-08-11', '2026-11-03'),
      quote: DAYS,
    })),
    {
      id: 'vt-2026-contests-justices-of-the-peace',
      office: JUSTICE_OF_THE_PEACE,
      year: 2026,
      expect: generalOnly('2026-11-03'),
      quote: JP_DAY,
    },
  ],
  cases: [
    {
      id: 'vt-2026-general-justices-of-the-peace',
      office: JUSTICE_OF_THE_PEACE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2026-04-27',
          closesOn: '2026-07-20',
          petitionDue: '2026-07-20',
        },
      ],
      quote: JP_INDEPENDENT,
    },
  ],
};
