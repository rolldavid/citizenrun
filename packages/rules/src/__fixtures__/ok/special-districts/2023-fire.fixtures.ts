// The 2023 fire protection district elections, from the State Election Board's 2023 Fire Protection
// District Board of Directors Candidate Filing and Information packet: the July filing period at
// the county election board and the November election of a year with no General Election.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DIRECTOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title:
      'Fire Protection District Board of Directors Candidate Filing and Information, 2023 (Oklahoma State Election Board)',
    url: 'https://www.oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2023-fire-protection-districts/fire-protection-district-filing-packet-2023.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'ab6e9799e9463d2c86329eec36394f9adda309826e90108704cc9f02d087e4f1',
  },
  contests: [
    {
      id: 'ok-2023-fire-contests',
      office: FIRE_DIRECTOR,
      year: 2023,
      expect: [{ date: '2023-11-14', kind: 'general', party: null }],
      quote: 'Election Date: November 14, 2023',
    },
  ],
  cases: [
    {
      id: 'ok-2023-fire',
      office: FIRE_DIRECTOR,
      contest: { date: '2023-11-14', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-07-10',
          closesOn: '2023-07-12',
          closesTime: '17:00',
          withdrawalDeadline: '2023-07-14',
        },
      ],
      quote:
        'Monday, July 10, 8:00 a.m. – 5:00 p.m. … Wednesday, July 12, 8:00 a.m. – 5:00 p.m. … A candidate may withdraw from the Election by filing a notice with the Secretary of the County Election Board before 5:00 p.m. on the Friday following the close of the filing period.',
    },
  ],
};
