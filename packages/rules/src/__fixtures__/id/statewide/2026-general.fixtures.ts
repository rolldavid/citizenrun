// The November 3, 2026 general election as the Secretary of State's 2026 calendar publishes it: an
// independent candidate files a declaration during the primary's filing period (34-708 (2)), from
// 8 a.m. on February 23 to 5 p.m. on February 27, and may withdraw until Friday, September 4, the
// ninth Friday before the general (34-717 (2)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { EXECUTIVES, LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const WINDOW =
  'FEB. 23 – 27 Candidate Filing Period for Federal, State, Legislative, and Judicial Offices: Candidates may file declarations of candidacy with the Secretary of State beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period.';
const WITHDRAWAL =
  'SEP. 4 Candidate Withdrawal Deadline: Last day partisan and nonpartisan candidates can withdraw from the Nov. 3 election.';

const OFFICES = [...EXECUTIVES, ...LEGISLATORS];

export const fixture: RulesFixture = {
  state: 'ID',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    ...OFFICES.map(([name, office]) => ({
      id: `id-2026-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2026-02-23',
          closesOn: '2026-02-27',
          closesTime: '17:00',
        },
      ],
      quote: WINDOW,
    })),
    ...OFFICES.map(([name, office]) => ({
      id: `id-2026-general-${name}-withdrawal`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent' as const, withdrawalDeadline: '2026-09-04' }],
      quote: WITHDRAWAL,
    })),
  ],
};
