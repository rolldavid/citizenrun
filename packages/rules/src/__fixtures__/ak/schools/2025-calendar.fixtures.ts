// The Division of Elections' 2025 election calendar (a Wayback Machine copy of its own page, capture
// 20250906070204, D-955): the regional school board election of October 7, 2025 with its
// declaration, withdrawal and write-in deadlines, and the date of the municipalities' October
// election.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_MEMBER, REGIONAL_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title:
      'Alaska Division of Elections: Election Calendar, 2025 (web.archive.org capture 20250906070204)',
    url: 'https://www.elections.alaska.gov/calendar/',
    retrievedOn: '2026-12-15',
    sha256: '5e15ade000235274e48dfa2250489a65fa485b0da7f3a0160b161fd2786e4018',
  },
  contests: [
    {
      id: 'ak-2025-reaa-contests',
      office: REGIONAL_MEMBER,
      year: 2025,
      expect: [{ date: '2025-10-07', kind: 'general', party: null }],
      quote: '10/07/2025 | REAA ELECTION DAY. Polls open 8am to 8pm. | (25REAA)',
    },
    {
      id: 'ak-2025-municipal-contests',
      office: MUNICIPAL_MEMBER,
      year: 2025,
      expect: [{ date: '2025-10-07', kind: 'general', party: null }],
      quote:
        'Deadline for voters to register to vote or update their registration for REAA and for local municipalities that have an October 7th election.',
    },
  ],
  cases: [
    {
      id: 'ak-2025-reaa-declaration',
      office: REGIONAL_MEMBER,
      contest: { date: '2025-10-07', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2025-08-01', withdrawalDeadline: '2025-08-20' }],
      quote:
        '08/01/2025 | Deadline for Candidates to file for 25REAA | 08/20/2025 | Withdrawal deadline for REAA candidates.',
    },
    {
      id: 'ak-2025-reaa-write-in',
      office: REGIONAL_MEMBER,
      contest: { date: '2025-10-07', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2025-10-02' }],
      quote: '10/02/2025 | Deadline for write-in candidate to submit a letter of intent.',
    },
  ],
};
