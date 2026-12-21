// The 2024 party primaries and general election of the school committees, as the Department of
// State's 2024 election calendar guide states them for local offices (PIPE-rules-fixtures): the
// declaration of candidacy from 24 to 26 June, the nomination papers due with the local boards on
// 12 July, the local candidates' withdrawals by 15 July, the primaries on 10 September and the
// general election on 5 November. The guide gives no fixed day for local papers before 2025
// (§ 17-14-4(a) as read takes effect on 1 January 2025), so petitionOpens is not compared.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DATES_2024, QUOTE_2024 } from './calendars.ts';
import { EVEN_YEAR_NONPARTISAN, TOWN_COMMITTEE } from './offices.ts';

const FILING = {
  opensOn: '2024-06-24',
  closesOn: '2024-06-26',
  closesTime: '16:00',
  petitionDue: '2024-07-12',
  withdrawalDeadline: '2024-07-15',
} as const;

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ri-schools-2024-town-school-committee-contests',
      office: TOWN_COMMITTEE,
      year: 2024,
      expect: [
        { date: '2024-09-10', kind: 'primary', party: 'democratic' },
        { date: '2024-09-10', kind: 'primary', party: 'republican' },
        GENERAL,
      ],
      quote: DATES_2024,
    },
    ...EVEN_YEAR_NONPARTISAN.map((office) => ({
      id: `ri-schools-2024-${office.templateKey}-contests`,
      office,
      year: 2024,
      expect: [GENERAL],
      quote: DATES_2024,
    })),
  ],
  cases: [
    {
      id: 'ri-schools-2024-primary-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: { date: '2024-09-10', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', ...FILING }],
      quote: QUOTE_2024,
    },
    {
      id: 'ri-schools-2024-general-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: GENERAL,
      expect: [{ track: 'independent', ...FILING }],
      quote: QUOTE_2024,
    },
    ...EVEN_YEAR_NONPARTISAN.map((office) => ({
      id: `ri-schools-2024-general-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan' as const, ...FILING }],
      quote: QUOTE_2024,
    })),
  ],
};
