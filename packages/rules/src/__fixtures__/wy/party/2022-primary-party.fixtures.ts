// The precinct committee seats at the primary of 2022-08-16 (W.S. 22-2-104(b)): the application
// window of 22-5-209, 96 to 81 days before it (2022-05-12 to 2022-05-27), as the Secretary of
// State's calendar publishes it.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { OFFICES } from './offices.ts';

const PRIMARY =
  'Tue Aug 16, 2022 PRIMARY ELECTION (7am-7pm) Polls open 7:00 am - 7:00pm. (See polling place locator on SOS website) W.S. 22-2-104';
const APPLICATION =
  'Thu May 12, 2022 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 27th) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';
const DEMOCRATIC = { date: '2022-08-16', kind: 'primary', party: 'democratic' } as const;
const REPUBLICAN = { date: '2022-08-16', kind: 'primary', party: 'republican' } as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: OFFICES.map(([name, office]) => ({
    id: `wy-2022-precinct-${name}-contests`,
    office,
    year: 2022,
    expect: [DEMOCRATIC, REPUBLICAN],
    quote: PRIMARY,
  })),
  cases: OFFICES.map(([name, office], index) => ({
    id: `wy-2022-primary-precinct-${name}-application`,
    office,
    contest: index === 0 ? REPUBLICAN : DEMOCRATIC,
    expect: [{ track: 'party_primary', opensOn: '2022-05-12', closesOn: '2022-05-27' }],
    quote: `${APPLICATION} … ${PRIMARY}`,
  })),
};
