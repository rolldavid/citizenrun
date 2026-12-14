import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_OFFICES } from './offices.ts';

// The March 2028 primary's filing period as the Secretary of State publishes it (D-380); the page
// gives no petition dates for independent candidates yet.
const OPENS =
  'First day to file for all other candidates for offices that are regularly scheduled to be on the Primary ballot; first day for independent candidates to file declaration of intent. Saturday, November 13, 2027';
const CLOSES =
  'Filing deadline for primary candidates; filing deadline for independent candidates to file declaration of intent. Monday, December 13, 2027 at 6:00 PM';

const PRIMARY = { date: '2028-03-07', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2028-11-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Important Election Dates',
    url: 'https://www.sos.texas.gov/elections/important-election-dates',
    retrievedOn: '2026-12-09',
    sha256: 'cb4d22e63871ab35761e4f73958d8cd4398ab664578fbb1a3dd2c16ba7dcffd0',
  },
  contests: [],
  cases: Object.entries(APPELLATE_OFFICES).flatMap(([name, office]) => [
    {
      id: `tx-2028-${name}-party-primary`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES}`,
    },
    {
      id: `tx-2028-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES}`,
    },
  ]),
};
