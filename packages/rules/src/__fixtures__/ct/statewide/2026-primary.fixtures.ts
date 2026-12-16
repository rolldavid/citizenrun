// The 2026-08-11 state primary, as the Secretary of the State's 2026 election calendar publishes it
// (PIPE-rules-fixtures): primary petition forms for state offices and Representative in Congress
// from April 28, for the district offices of state senator and state representative from May 26,
// and every primary petition submitted to the registrars of voters by 4:00 p.m. on June 9. One
// party-primary case per office on the 2026 ballot.
import type { RulesFixture } from '../../../types.ts';
import { ASSEMBLY, GOVERNOR, OFFICERS, STATE_HOUSE, US_HOUSE, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, 2026 Election Calendar (rev. 05.28.26)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2026-elections/2026-election-calendar-122325.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'c3d95d2253b1e6b9e2bbdb64b461ed19871695493eda2df2226eec5f79f1ef55',
} as const;

const DATES =
  'August 11, 2026, from 6:00 a.m. to 8:00 p.m. (Tuesday) All Election Officials Primary – State, District, and Municipal Office. Primary day if valid petition(s) are filed, or consent by 15% candidates have been filed. … 5. Election – November 3, 2026 (6:00 a.m. – 8:00 p.m.)';

const FILED =
  'June 9, 2026, at 4:00 p.m. (Tuesday) Registrars Primary Petitions – Filing – State and District Office. Primary petitions for opposing candidates of the major party for state office and district office, including Representative in Congress, must be submitted to the respective registrars of voters by 4:00 p.m. on this date.';

const STATE =
  'April 28, 2026 (Tuesday) Secretary of the State Primary Petitions Available. Petition forms for people desiring to oppose party-endorsed candidates for state office or the district office of Representative in Congress are available from the Secretary of the State beginning on this day. (§ 9-404a) … ' +
  FILED;

const DISTRICT =
  'May 26, 2026 (Tuesday) Secretary of the State Primary Petitions Available – District Office. Petition forms for people desiring to oppose candidates for the district offices of state senator, state representative, or judge of probate must be available from the Secretary of the State. (§ 9-404a) … ' +
  FILED;

const PRIMARY = { date: '2026-08-11', kind: 'primary', party: 'democratic' } as const;

const filed = (petitionOpens: string) => ({
  track: 'party_primary' as const,
  petitionOpens,
  petitionDue: '2026-06-09',
  closesOn: '2026-06-09',
  closesTime: '16:00',
});

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [
    {
      id: 'ct-2026-governor-contests',
      office: GOVERNOR,
      year: 2026,
      expect: [
        { date: '2026-08-11', kind: 'primary', party: 'democratic' },
        { date: '2026-08-11', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DATES,
    },
    {
      id: 'ct-2026-state-house-contests',
      office: STATE_HOUSE,
      year: 2026,
      expect: [
        { date: '2026-08-11', kind: 'primary', party: 'democratic' },
        { date: '2026-08-11', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    ...[...OFFICERS, US_HOUSE].map((office) => ({
      id: `ct-statewide-2026-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [filed('2026-04-28')],
      quote: STATE,
    })),
    ...ASSEMBLY.map((office) => ({
      id: `ct-statewide-2026-primary-${caseKey(office)}`,
      office,
      contest: PRIMARY,
      expect: [filed('2026-05-26')],
      quote: DISTRICT,
    })),
  ],
};
