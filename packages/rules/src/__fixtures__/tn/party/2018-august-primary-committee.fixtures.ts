// The state executive committee at the August 2, 2018 primary, from the Shelby County Election
// Commission's offices and dates (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_COMMITTEEMAN, SHELBY_COMMITTEEWOMAN } from './offices.ts';

const ELECTED =
  'Shelby County General Election & State/Federal Primary Thursday, August 2, 2018 … Democratic Primary Republican Primary … Governor Governor … District 29 - Committeewoman District 29 - Committeewoman District 29 - Committeeman District 29 - Committeeman';
const DATES =
  'Qualifying Deadline: Thursday, April 5, 2018 at 12:00 Noon Withdrawal Deadline: Thursday, April 12, 2018 at 12:00 Noon';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission, Shelby County General Election & State/Federal Primary, Thursday, August 2, 2018: offices and dates (web.archive.org capture 20240622085557)',
    url: 'https://www.electionsshelbytn.gov/sites/default/files/documents/elections/2018/08.02%20County%20General%2C%20State%20Primary/Offices%20to%20be%20Elected%20August%20Dates%20and%20Offices.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'c52ef8a8ccf993a79d6c80e28e38622157d66ac54e7ac5fe348581d4cabb1105',
  },
  contests: [
    {
      id: 'tn-2018-state-executive-committee-contests',
      office: SHELBY_COMMITTEEMAN,
      year: 2018,
      expect: [
        { date: '2018-08-02', kind: 'primary', party: 'democratic' },
        { date: '2018-08-02', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'tn-2018-primary-committeeman-democratic',
      office: SHELBY_COMMITTEEMAN,
      contest: { date: '2018-08-02', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2018-04-05',
          closesTime: '12:00',
          withdrawalDeadline: '2018-04-12',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
    {
      id: 'tn-2018-primary-committeewoman-republican',
      office: SHELBY_COMMITTEEWOMAN,
      contest: { date: '2018-08-02', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2018-04-05',
          closesTime: '12:00',
          withdrawalDeadline: '2018-04-12',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
  ],
};
