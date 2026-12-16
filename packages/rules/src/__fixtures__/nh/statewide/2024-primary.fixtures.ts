// The 2024 state primary's filing period of the statewide family's offices, as the Secretary of
// State's 2024 political calendar states it (PIPE-rules-fixtures): read from the web.archive.org
// capture of the Secretary of State's own page (D-955), whose host refuses automated requests.
import type { RulesFixture } from '../../../types.ts';
import { PARTISAN_OFFICES, STATE_HOUSE } from './offices.ts';

export const CALENDAR_2024: RulesFixture['source'] = {
  title:
    'New Hampshire Secretary of State, 2024-2025 Political Calendar (web.archive.org capture 20231209140239)',
  url: 'https://www.sos.nh.gov/elections/2024-2025-political-calendar',
  retrievedOn: '2026-12-16',
  sha256: '496e671c6d9a1ba1aa526ce87cf32acde97dcf04b903ed215046f66a5639f55b',
};

const PERIOD =
  'June 5 - 14 Filing period for all offices for state primary election. RSA 655:14; 652:20';
const LAST =
  'June 14 5:00 p.m. – Filing a declaration of candidacy or a declaration of intent with the Secretary of State on the last day of the filing period, must be done in person. RSA 655:15, 16, 652:20; 655:43, II';
const WITHDRAW =
  'Any candidate who wishes to withdraw must do so in writing no later than 5:00 p.m. on the last day of the filing period with the Secretary of State. RSA 655:30';
const DATES = 'STATE PRIMARY ELECTION – September 10, 2024 GENERAL ELECTION – November 5, 2024';

const PARTIES = ['democratic', 'republican'] as const;

export const fixture: RulesFixture = {
  state: 'NH',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nh-statewide-2024-state-house-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-09-10', kind: 'primary', party: 'democratic' },
        { date: '2024-09-10', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: PARTISAN_OFFICES.map((office, index) => ({
    id: `nh-statewide-2024-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-09-10', kind: 'primary', party: PARTIES[index % 2] ?? 'democratic' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-06-05',
        closesOn: '2024-06-14',
        closesTime: '17:00',
        withdrawalDeadline: '2024-06-14',
      },
    ],
    quote: `${PERIOD} … ${LAST} … ${WITHDRAW} … ${DATES}`,
  })),
};
