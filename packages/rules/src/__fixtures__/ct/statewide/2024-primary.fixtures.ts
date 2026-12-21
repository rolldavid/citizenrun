// The 2024-08-13 state primary, as the Secretary of the State's 2024 state election calendar
// publishes it (PIPE-rules-fixtures): primary petitions for U.S. Senator and Representative in
// Congress issued from April 30, for the district offices from May 28, and filed by 4:00 p.m. on
// June 11. One party-primary case per office on the 2024 ballot (no state officer is elected).
import type { RulesFixture } from '../../../types.ts';
import { ASSEMBLY, STATE_HOUSE, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 5, 2024, State Election Calendar (5/9/2024)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2024-election/2024-ec_5-9-24.pdf',
  retrievedOn: '2026-12-15',
  sha256: '274ff9fd232d82948d620901dbe2989ee1e1ad10fb143d682973891ae926fd09',
} as const;

const QUOTE =
  'Statewide / Rep. in Congress petitions issued: April 30, 2024 District office petitions issued: May 28, 2024 Primary petitions filed by: June 11, 2024 (4:00 p.m.) Early voting period: August 5 to August 11, 2024 Primary (6:00 a.m. – 8:00 p.m.): August 13, 2024';

const DATES =
  'Primary (6:00 a.m. – 8:00 p.m.): August 13, 2024 … Election day (6:00 a.m. – 8:00 p.m.): November 5, 2024';

const PRIMARY = { date: '2024-08-13', kind: 'primary', party: 'republican' } as const;

const filed = (petitionOpens: string) => ({
  track: 'party_primary' as const,
  petitionOpens,
  petitionDue: '2024-06-11',
  closesOn: '2024-06-11',
  closesTime: '16:00',
});

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [
    {
      id: 'ct-2024-state-house-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-08-13', kind: 'primary', party: 'democratic' },
        { date: '2024-08-13', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES,
    },
    {
      id: 'ct-2024-us-senate-contests',
      office: US_SENATE,
      year: 2024,
      expect: [
        { date: '2024-08-13', kind: 'primary', party: 'democratic' },
        { date: '2024-08-13', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    ...[US_SENATE, US_HOUSE].map((office) => ({
      id: `ct-statewide-2024-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [filed('2024-04-30')],
      quote: QUOTE,
    })),
    ...ASSEMBLY.map((office) => ({
      id: `ct-statewide-2024-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [filed('2024-05-28')],
      quote: QUOTE,
    })),
  ],
};
