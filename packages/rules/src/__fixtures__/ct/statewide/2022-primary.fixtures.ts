// The 2022-08-09 state primary, as the Secretary of the State's 2022 state election calendar
// publishes it (PIPE-rules-fixtures): primary petitions for state offices and Representative in
// Congress issued from April 26, for the district offices from May 24, and filed by 4:00 p.m. on
// June 7. One party-primary case per office on the 2022 ballot.
import type { RulesFixture } from '../../../types.ts';
import { ASSEMBLY, GOVERNOR, OFFICERS, US_HOUSE, US_SENATE, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 8, 2022 State Election Calendar (Rev. 12/21)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2022-election/2022-election-calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '1cc940aacd9f6d4b25d9147811999b23e6a300a7d72fde302e3a26a67ce9aadd',
} as const;

const QUOTE =
  'Statewide / Rep. in Congress petitions issued: April 26, 2022 District office petitions issued beginning: May 24, 2022 Primary petitions filed by: June 7, 2022 (4:00 p.m.) Primary (6:00 a.m. - 8:00 p.m.): August 9, 2022';

const DATES =
  'Primary (6:00 a.m. - 8:00 p.m.): August 9, 2022 … 4. ELECTION -- November 8, 2022 (6:00 a.m. - 8:00 p.m.) Governor and Lieutenant Governor, U.S. Senator, Representative in Congress, State Senator, State Representative, Secretary of the State, Treasurer, Comptroller, Attorney General, Judge of Probate and Registrar of Voters';

const PRIMARY = { date: '2022-08-09', kind: 'primary', party: 'democratic' } as const;

const filed = (petitionOpens: string) => ({
  track: 'party_primary' as const,
  petitionOpens,
  petitionDue: '2022-06-07',
  closesOn: '2022-06-07',
  closesTime: '16:00',
});

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [
    {
      id: 'ct-2022-governor-contests',
      office: GOVERNOR,
      year: 2022,
      expect: [
        { date: '2022-08-09', kind: 'primary', party: 'democratic' },
        { date: '2022-08-09', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    ...[...OFFICERS, US_SENATE, US_HOUSE].map((office) => ({
      id: `ct-statewide-2022-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [filed('2022-04-26')],
      quote: QUOTE,
    })),
    ...ASSEMBLY.map((office) => ({
      id: `ct-statewide-2022-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [filed('2022-05-24')],
      quote: QUOTE,
    })),
  ],
};
