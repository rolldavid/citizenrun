// The judges of probate at the 2018-08-14 primary and the 2018-11-06 state election, as the Secretary of the State's 2018 state election calendar publishes them (PIPE-rules-fixtures): the contests,
// and the primary petitions of a district of several towns (§§ 9-400(b), 9-404a) and of a district
// of one town (§ 9-405(a)(2)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2018 } from './calendars.ts';
import { PROBATE_DISTRICT, PROBATE_OFFICES, PROBATE_TOWN, caseKey } from './offices.ts';

const DATES =
  'Primary (6:00 a.m. - 8:00 p.m.): August 14, 2018 … 4. ELECTION -- November 6, 2018 (6:00 a.m. - 8:00 p.m.) Governor and Lieutenant Governor, U.S. Senator, Representative in Congress, State Senator, State Representative, Secretary of the State, Treasurer, Comptroller, Attorney General, Judge of Probate and Registrar of Voters';

const DISTRICT =
  'Candidates for State and District Office (Governor and Lieutenant Governor, U.S. Senator, Representative in Congress, Secretary of the State, Treasurer, Comptroller, Attorney General and multi-town State Senator, State Representative and Judge of Probate). … District office petitions issued beginning: May 29, 2018 Primary petitions filed by: June 12, 2018 (4:00 p.m.) Primary (6:00 a.m. - 8:00 p.m.): August 14, 2018';

const TOWN =
  'Candidates for Municipal Office (including single-town State Representative, Judge of Probate and Registrars of Voters). … Primary petitions filed by: June 12, 2018 (4:00 p.m.) … Primary (6:00 a.m. - 8:00 p.m.): August 14, 2018';

export const fixture: RulesFixture = {
  state: 'CT',
  source: CALENDAR_2018,
  contests: PROBATE_OFFICES.map((office) => ({
    id: `ct-court-2018-${caseKey(office)}-contests`,
    office,
    year: 2018,
    expect: [
      { date: '2018-08-14', kind: 'primary' as const, party: 'democratic' },
      { date: '2018-08-14', kind: 'primary' as const, party: 'republican' },
      { date: '2018-11-06', kind: 'general' as const, party: null },
    ],
    quote: DATES,
  })),
  cases: [
    {
      id: `ct-court-2018-primary-${caseKey(PROBATE_DISTRICT)}`,
      office: PROBATE_DISTRICT,
      contest: { date: '2018-08-14', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2018-05-29',
          petitionDue: '2018-06-12',
          closesOn: '2018-06-12',
          closesTime: '16:00',
        },
      ],
      quote: DISTRICT,
    },
    {
      id: `ct-court-2018-primary-${caseKey(PROBATE_TOWN)}`,
      office: PROBATE_TOWN,
      contest: { date: '2018-08-14', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', petitionDue: '2018-06-12', closesOn: '2018-06-12', closesTime: '16:00' },
      ],
      quote: TOWN,
    },
  ],
};
