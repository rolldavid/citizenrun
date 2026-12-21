// The high bailiff's 2024 primary of 13 August and general election of 5 November, as the Secretary
// of State's 2024 elections calendar publishes them. The sheriff and the State's Attorney were not
// elected in 2024 (four-year terms elected in 2022 and 2026), so only the high bailiff has cases.
// The calendar's last day for independent candidates names "statewide office and general assembly";
// the section it cites, 17 V.S.A. § 2402(d)(1), sets the same day for any other independent
// candidate, a county officer included.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { HIGH_BAILIFF } from './offices.ts';

const DAYS =
  'August 13 (Tuesday) STATEWIDE PRIMARY ELECTION DAY A primary election shall be held on the second Tuesday in August in each even numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election … November 5 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';
const PRIMARY =
  'April 22 (Monday) Major party candidates for August primary- First day to file petitions and consent forms for candidates who wish to be on the ballot for a major party primary. 17 V.S.A. 2356. … May 30 (Thursday) Major party candidates for August primary- Last day primary petitions and consent form for candidates who wish to be on the ballot for a major party primary 17 V.S.A. 2356. Must be filed by 5:00 p.m.';
const INDEPENDENT =
  'Independent candidates for November General Election (including presidential candidates)- First day petitions and consent forms can be filed for the November General Election. 17 V.S.A. 2402(d). … August 8 (Thursday) Independent candidates for statewide office and general assembly- Last day to turn in petition and consent forms to appear on the ballot in the November general election (5:00 p.m. the Thursday prior to the primary at the Secretary of State’s Office).';

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'vt-2024-contests-county-row-other',
      office: HIGH_BAILIFF,
      year: 2024,
      expect: electedYear('2024-08-13', '2024-11-05'),
      quote: DAYS,
    },
  ],
  cases: [
    {
      id: 'vt-2024-primary-county-row-other',
      office: HIGH_BAILIFF,
      contest: { date: '2024-08-13', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-04-22',
          closesOn: '2024-05-30',
          closesTime: '17:00',
          petitionDue: '2024-05-30',
        },
      ],
      quote: PRIMARY,
    },
    {
      id: 'vt-2024-general-county-row-other',
      office: HIGH_BAILIFF,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2024-04-22',
          closesOn: '2024-08-08',
          closesTime: '17:00',
          petitionDue: '2024-08-08',
        },
      ],
      quote: INDEPENDENT,
    },
  ],
};
