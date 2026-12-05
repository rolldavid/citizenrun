// The state executive committee at the August 4, 2022 primary, from the Shelby County Election
// Commission's key dates (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_COMMITTEEMAN, SHELBY_COMMITTEEWOMAN } from './offices.ts';

const ELECTED =
  'County General Election and State/Federal Primary Election—Thursday, August 4, 2022 … Democratic Primary Republican Primary … Governor Governor … District 29 - Committeewoman District 29 - Committeewoman District 29 - Committeeman District 29 - Committeeman';
const DATES =
  'Qualifying Deadline Thursday, April 7, 2022 12:00 Noon** Withdrawal Deadline Thursday, April 14, 2022';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission, Key Dates and Offices to be Elected, August 2022 Election (web.archive.org capture 20211206091617)',
    url: 'https://www.electionsshelbytn.gov/sites/default/files/documents/elections/2022/August2022/Key%20Dates%20and%20Offices%20to%20be%20Elected%20August%20%202022%20Election.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'fe23fc2c4cc55192033052cefb75faf14cad21b35caf9082e28afec09a94fe8f',
  },
  contests: [
    {
      id: 'tn-2022-state-executive-committee-contests',
      office: SHELBY_COMMITTEEWOMAN,
      year: 2022,
      expect: [
        { date: '2022-08-04', kind: 'primary', party: 'democratic' },
        { date: '2022-08-04', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'tn-2022-primary-committeewoman-democratic',
      office: SHELBY_COMMITTEEWOMAN,
      contest: { date: '2022-08-04', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-04-07',
          closesTime: '12:00',
          withdrawalDeadline: '2022-04-14',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
    {
      id: 'tn-2022-primary-committeeman-republican',
      office: SHELBY_COMMITTEEMAN,
      contest: { date: '2022-08-04', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-04-07',
          closesTime: '12:00',
          withdrawalDeadline: '2022-04-14',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
  ],
};
