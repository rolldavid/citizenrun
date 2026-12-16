// The 2026 party primaries and general election of the school committees, as the Department of
// State's 2026 election calendar guide states them for local offices (PIPE-rules-fixtures): the
// declaration of candidacy from 22 to 24 June, the nomination papers from the local boards on 30 June
// and due on 10 July, the local candidates' withdrawals by 13 July, the primaries on Wednesday
// 9 September (the day after the eighth Tuesday, the day after Labor Day) and the general election
// on 3 November.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DATES_2026, QUOTE_2026 } from './calendars.ts';
import { EVEN_YEAR_NONPARTISAN, TOWN_COMMITTEE } from './offices.ts';

const FILING = {
  opensOn: '2026-06-22',
  closesOn: '2026-06-24',
  closesTime: '16:00',
  petitionOpens: '2026-06-30',
  petitionDue: '2026-07-10',
  withdrawalDeadline: '2026-07-13',
} as const;

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ri-schools-2026-town-school-committee-contests',
      office: TOWN_COMMITTEE,
      year: 2026,
      expect: [
        { date: '2026-09-09', kind: 'primary', party: 'democratic' },
        { date: '2026-09-09', kind: 'primary', party: 'republican' },
        GENERAL,
      ],
      quote: DATES_2026,
    },
    ...EVEN_YEAR_NONPARTISAN.map((office) => ({
      id: `ri-schools-2026-${office.templateKey}-contests`,
      office,
      year: 2026,
      expect: [GENERAL],
      quote: DATES_2026,
    })),
  ],
  cases: [
    {
      id: 'ri-schools-2026-primary-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: { date: '2026-09-09', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...FILING }],
      quote: QUOTE_2026,
    },
    {
      id: 'ri-schools-2026-general-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: GENERAL,
      expect: [{ track: 'independent', ...FILING }],
      quote: QUOTE_2026,
    },
    ...EVEN_YEAR_NONPARTISAN.map((office) => ({
      id: `ri-schools-2026-general-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan' as const, ...FILING }],
      quote: QUOTE_2026,
    })),
  ],
};
