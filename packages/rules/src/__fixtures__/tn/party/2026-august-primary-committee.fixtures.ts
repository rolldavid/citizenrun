// The state executive committee at the August 6, 2026 primary, from the Division of Elections' key
// dates for the 2026 cycle as the Hawkins County Election Commission publishes them.
import type { RulesFixture } from '../../../types.ts';
import { HAWKINS_COMMITTEEWOMAN } from './offices.ts';

const ELECTED =
  'Thursday, August 6, 2026 - Primary and General Election Primary elections will be held for Governor, U.S. Senate, U.S. House, Tennessee Senate (odd-numbered districts), Tennessee House, and Republican and Democratic State Executive Committees.';
const DATES =
  'Qualifying Deadline* … Tuesday, March 10, 2026,12:00 Noon * This qualifying deadline applies to primary and independent candidates for the offices on the August primary ballot. Withdrawal Deadline … Tuesday, March 17, 2026, 12:00 Noon';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Tennessee Secretary of State, Division of Elections, Key Dates for the 2026 Election Cycle (Hawkins County Election Commission copy)',
    url: 'https://www.hawkinscountytn.gov/pdfs/elections/election_key_dates.pdf',
    retrievedOn: '2026-12-04',
    sha256: '5ae96e50d44731c14f45b08b40dd4954dd70765b80a98efadc13857811551186',
  },
  contests: [
    {
      id: 'tn-2026-state-executive-committee-contests',
      office: HAWKINS_COMMITTEEWOMAN,
      year: 2026,
      expect: [
        { date: '2026-08-06', kind: 'primary', party: 'democratic' },
        { date: '2026-08-06', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'tn-2026-primary-committeewoman-democratic',
      office: HAWKINS_COMMITTEEWOMAN,
      contest: { date: '2026-08-06', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-10',
          closesTime: '12:00',
          withdrawalDeadline: '2026-03-17',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
    {
      id: 'tn-2026-primary-committeewoman-republican',
      office: HAWKINS_COMMITTEEWOMAN,
      contest: { date: '2026-08-06', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-10',
          closesTime: '12:00',
          withdrawalDeadline: '2026-03-17',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
  ],
};
