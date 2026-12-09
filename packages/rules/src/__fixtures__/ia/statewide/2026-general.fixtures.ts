// The 2026 general election's nonparty nominations for state offices, from the Secretary of
// State's 2026 General Election Candidate's Guide, revised February 4, 2026 (a Wayback Machine copy of its own file,
// D-955; the Secretary of State's host refuses automated requests).
import type { RulesFixture } from '../../../types.ts';
import { GENERAL_OFFICES_STATE_YEAR, LIEUTENANT_GOVERNOR, officeLabel } from './offices.ts';

const ELECTION_DAY = 'Tue, Nov 3 … General Election Day';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const WINDOW =
  'Federal and State Offices (except President and Vice President): First day: Monday, February 23, 2026 Last day: Tuesday, June 2, 2026 – 5 p.m.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Iowa Secretary of State: 2026 General Candidate’s Guide, Rev. 2/4/2026 (web.archive.org capture 20261001145037)',
    url: 'https://sos.iowa.gov/sites/default/files/2026-07/2026%20General%20Candidate%27s%20Guide.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e0ce5f9fae211855dd962576ff2ce1c2e78b82b31786ef0bd85d24fd0e028aa6',
  },
  contests: [
    {
      id: 'ia-2026-contests-lieutenant-governor',
      office: LIEUTENANT_GOVERNOR,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: ELECTION_DAY,
    },
  ],
  cases: GENERAL_OFFICES_STATE_YEAR.map((office) => ({
    id: `ia-2026-general-${officeLabel(office)}`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', opensOn: '2026-02-23', closesOn: '2026-06-02', closesTime: '17:00' }],
    quote: WINDOW,
  })),
};
