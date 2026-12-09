// The 2022 general election's nonparty nominations for state offices, from the Secretary of
// State's 2022 General Election Candidate's Guide, revised June 2022 (a Wayback Machine copy of its own file,
// D-955; the Secretary of State's host refuses automated requests).
import type { RulesFixture } from '../../../types.ts';
import { GENERAL_OFFICES_STATE_YEAR, officeLabel } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const WINDOW =
  'Federal and State Offices (except President and Vice President): First day: Monday, August 1, 2022 Last day: Saturday, August 27, 2022 – 5 p.m.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Iowa Secretary of State: 2022 General Election Candidate’s Guide, Rev. June 2022 (web.archive.org capture 20221102180912)',
    url: 'https://sos.iowa.gov/elections/pdf/candidates/2022gencandguide.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'd3364a713a81452f7b95dd762b5690d80dc2de89b946d5ba81d7fb889da46525',
  },
  contests: [],
  cases: GENERAL_OFFICES_STATE_YEAR.map((office) => ({
    id: `ia-2022-general-${officeLabel(office)}`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', opensOn: '2022-08-01', closesOn: '2022-08-27', closesTime: '17:00' }],
    quote: WINDOW,
  })),
};
