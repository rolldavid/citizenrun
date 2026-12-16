// The judges of probate at the 2026-08-11 primary and the 2026-11-03 state election, as the Secretary of the State's 2026 election calendar publishes them (PIPE-rules-fixtures): the contests,
// and the primary petitions of a district of several towns (§§ 9-400(b), 9-404a) and of a district
// of one town (§ 9-405(a)(2)).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { PROBATE_DISTRICT, PROBATE_OFFICES, PROBATE_TOWN, caseKey } from './offices.ts';

const DATES =
  'August 11, 2026, from 6:00 a.m. to 8:00 p.m. (Tuesday) All Election Officials Primary – State, District, and Municipal Office. … 5. Election – November 3, 2026 (6:00 a.m. – 8:00 p.m.) Governor and Lieutenant Governor, U.S. Senator, Representative in Congress, State Senator, State Representative, Secretary of the State, Treasurer, Comptroller, Attorney General, Judge of Probate, and Registrar of Voters';

const DISTRICT =
  'May 26, 2026 (Tuesday) Secretary of the State Primary Petitions Available – District Office. Petition forms for people desiring to oppose candidates for the district offices of state senator, state representative, or judge of probate must be available from the Secretary of the State. (§ 9-404a) … June 9, 2026, at 4:00 p.m. (Tuesday) Registrars Primary Petitions – Filing – State and District Office. Primary petitions for opposing candidates of the major party for state office and district office, including Representative in Congress, must be submitted to the respective registrars of voters by 4:00 p.m. on this date.';

const TOWN =
  'Unless otherwise specified, candidates for municipal office include candidates for registrar of voters and candidates for state senator, state representative, and judge of probate representing a single-town district. … Primary Petitions – Filing – Municipal Office. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. on this date.';

export const fixture: RulesFixture = {
  state: 'CT',
  source: CALENDAR_2026,
  contests: PROBATE_OFFICES.map((office) => ({
    id: `ct-court-2026-${caseKey(office)}-contests`,
    office,
    year: 2026,
    expect: [
      { date: '2026-08-11', kind: 'primary' as const, party: 'democratic' },
      { date: '2026-08-11', kind: 'primary' as const, party: 'republican' },
      { date: '2026-11-03', kind: 'general' as const, party: null },
    ],
    quote: DATES,
  })),
  cases: [
    {
      id: `ct-court-2026-primary-${caseKey(PROBATE_DISTRICT)}`,
      office: PROBATE_DISTRICT,
      contest: { date: '2026-08-11', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2026-05-26',
          petitionDue: '2026-06-09',
          closesOn: '2026-06-09',
          closesTime: '16:00',
        },
      ],
      quote: DISTRICT,
    },
    {
      id: `ct-court-2026-primary-${caseKey(PROBATE_TOWN)}`,
      office: PROBATE_TOWN,
      contest: { date: '2026-08-11', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', petitionDue: '2026-06-09', closesOn: '2026-06-09', closesTime: '16:00' },
      ],
      quote: TOWN,
    },
  ],
};
