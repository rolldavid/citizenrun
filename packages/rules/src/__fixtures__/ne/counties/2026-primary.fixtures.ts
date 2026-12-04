// The county offices' May 12, 2026 primary, as the Secretary of State's 2026 Official Election
// Calendar publishes its filing deadlines (PIPE-rules-fixtures). February 15 was a Sunday and
// February 16 Presidents Day, so the incumbents' deadline moved to the 17th; March 1 was a Sunday,
// so the others' moved to the 2nd. One party-primary case per county office type (R-016).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear } from './calendars.ts';
import { BUTLER_OFFICES, DOUGLAS_DISTRICT_1, DOUGLAS_DISTRICT_2 } from './offices.ts';

const HEADER = 'Primary Election: May 12, 2026 General Election: November 3, 2026';
const QUOTE =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2026 election cycle. §32-606 … 17-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606 … 2-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606 … 1-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ne-2026-douglas-district-1-elected',
      office: DOUGLAS_DISTRICT_1,
      year: 2026,
      expect: electedYear('2026-05-12', '2026-11-03'),
      quote: HEADER,
    },
    {
      id: 'ne-2026-douglas-district-2-not-up',
      office: DOUGLAS_DISTRICT_2,
      year: 2026,
      expect: [],
      quote: HEADER,
    },
  ],
  cases: BUTLER_OFFICES.map((office) => ({
    id: `ne-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-05-12', kind: 'primary', party: 'republican' } as const,
    expect: [
      { track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-02-17', closesTime: '17:00' },
      { track: 'party_primary', opensOn: '2026-01-05', closesOn: '2026-03-02', closesTime: '17:00' },
      { track: 'write_in', closesOn: '2026-05-01', closesTime: '17:00' },
    ],
    quote: QUOTE,
  })),
};
