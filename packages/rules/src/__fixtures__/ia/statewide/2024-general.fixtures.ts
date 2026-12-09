// The 2024 general election's nonparty nominations for state offices, from the Secretary of
// State's 2024 General Election Candidate's Guide (a Wayback Machine copy of its own file,
// D-955; the Secretary of State's host refuses automated requests).
import type { RulesFixture } from '../../../types.ts';
import { GENERAL_OFFICES_2024, officeLabel } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const WINDOW =
  'Federal and State Offices (except President and Vice President): First day: Monday, July 29, 2024 Last day: Saturday, August 24, 2024 – 5 p.m.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Iowa Secretary of State: 2024 General Election Candidate’s Guide, Rev. June 2023 (web.archive.org capture 20240119220505)',
    url: 'https://sos.iowa.gov/elections/pdf/candidates/gencandguide.pdf',
    retrievedOn: '2026-12-08',
    sha256: '312e252b423513a027beeca43182c5aff47ce7b2fff1051e872dddd0d8823f6e',
  },
  contests: [],
  cases: GENERAL_OFFICES_2024.map((office) => ({
    id: `ia-2024-general-${officeLabel(office)}`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', opensOn: '2024-07-29', closesOn: '2024-08-24', closesTime: '17:00' }],
    quote: WINDOW,
  })),
};
