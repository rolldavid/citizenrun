// The November 8, 2022 general election: Twin Falls County's 2022 notice gives the independent
// candidates' deadline, 5 p.m. on March 11, the close of the primary's window (34-708 (2)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { EXECUTIVES, LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const QUOTE =
  'General Election November 8, 2022 Nominated at Primary Election or filed as an independent candidate by 5:00 p.m. March 11, 2022';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2022,
  contests: [],
  cases: [...EXECUTIVES, ...LEGISLATORS].map(([name, office]) => ({
    id: `id-2022-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2022-03-11', closesTime: '17:00' }],
    quote: QUOTE,
  })),
};
