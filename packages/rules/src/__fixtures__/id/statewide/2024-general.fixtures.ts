// The November 5, 2024 general election: Twin Falls County's 2024 notice gives the independent
// candidates' deadline, 5 p.m. on March 15, the close of the primary's window (34-708 (2)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const QUOTE =
  'General Election November 5, 2024 Nominated at Primary Election, certified to the Secretary of State by a political party or filed as an independent candidate by 5:00 p.m. March 15, 2024';

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2024,
  contests: [],
  cases: LEGISLATORS.map(([name, office]) => ({
    id: `id-2024-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2024-03-15', closesTime: '17:00' }],
    quote: QUOTE,
  })),
};
