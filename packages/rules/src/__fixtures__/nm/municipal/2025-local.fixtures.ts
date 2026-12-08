// The 2025 regular local election in the Secretary of State's candidate guide, with the mayors elected
// that year to a four-year term.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const CONTEST = { date: '2025-11-04', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: 2025 Regular Local Election Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2025/08/2025-Regular-Local-Election-Candidate-Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6171458844e1099b982cbce356c5acb6d0b079b41411b6cd8de3e3818f04b954',
  },
  contests: municipalContests(
    'nm-2025-muni-contest',
    ['governing-body-local', 'mayor-local-2025-1'],
    2025,
    [CONTEST],
    'November 4, 2025: ELECTION DAY',
  ),
  cases: [
    ...municipalCases(
      'nm-2025-muni-declaration',
      ['governing-body-local', 'mayor-local-2025-1'],
      CONTEST,
      { track: 'nonpartisan', opensOn: '2025-08-26', closesOn: '2025-08-26', closesTime: '17:00' },
      'When to file August 26, 2025, between 9:00 a.m. and 5:00 p.m.',
    ),
    ...municipalCases(
      'nm-2025-muni-write-in',
      ['governing-body-local', 'mayor-local-2025-1'],
      CONTEST,
      { track: 'write_in', closesOn: '2025-09-02', closesTime: '17:00' },
      'When to file September 2, 2025, between 9:00 a.m. and 5:00 p.m.',
    ),
  ],
};
