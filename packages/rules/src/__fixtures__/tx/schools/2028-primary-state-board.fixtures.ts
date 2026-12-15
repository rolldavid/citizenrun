// The filing period for the March 7, 2028 primary, from the Secretary of State's "Important 2028
// Election Dates" (D-380: published), for a State Board of Education district on the 2024 list,
// whose members are elected again in 2028. The page gives no runoff or general date for 2028, so
// the year has no contests here.
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

const FILING =
  'Tuesday, March 7, 2028 - Primary Election … First day to file for all other candidates for offices that are regularly scheduled to be on the Primary ballot; first day for independent candidates to file declaration of intent. Saturday, November 13, 2027 Filing deadline for primary candidates; filing deadline for independent candidates to file declaration of intent. Monday, December 13, 2027 at 6:00 PM';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Important Election Dates',
    url: 'https://www.sos.texas.gov/elections/important-election-dates',
    retrievedOn: '2026-12-09',
    sha256: 'cb4d22e63871ab35761e4f73958d8cd4398ab664578fbb1a3dd2c16ba7dcffd0',
  },
  contests: [],
  cases: [
    {
      id: 'tx-2028-stateBoardDistrict1-party-primary',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2028-03-07', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: FILING,
    },
    {
      id: 'tx-2028-stateBoardDistrict1-independent',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2028-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: FILING,
    },
  ],
};
