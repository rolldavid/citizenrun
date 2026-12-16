// The Division of Elections' 2024 election calendar (a Wayback Machine copy of its own page, capture
// 20240905173959, D-955: the page now carries the current year's dates): the regional school board
// election of October 1, 2024 with its declaration, withdrawal and write-in deadlines, and the date
// of the municipalities' October election.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_MEMBER, REGIONAL_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title:
      'Alaska Division of Elections: Election Calendar, 2024 (web.archive.org capture 20240905173959)',
    url: 'https://www.elections.alaska.gov/calendar/',
    retrievedOn: '2026-12-15',
    sha256: 'c96bd1825764ef22dd974a4f54687cc8e3ad3d5d001f09af3f422630f3805cba',
  },
  contests: [
    {
      id: 'ak-2024-reaa-contests',
      office: REGIONAL_MEMBER,
      year: 2024,
      expect: [{ date: '2024-10-01', kind: 'general', party: null }],
      quote:
        '10/01/2024 | REAA ELECTION DAY. Polls open 8am to 8pm. | Date is set as the first Tuesday in October each year. (24REAA)',
    },
    {
      id: 'ak-2024-municipal-contests',
      office: MUNICIPAL_MEMBER,
      year: 2024,
      expect: [{ date: '2024-10-01', kind: 'general', party: null }],
      quote:
        'Deadline for voters to register to vote or update their registration for REAA and for local municipalities that have an October 1 election.',
    },
  ],
  cases: [
    {
      id: 'ak-2024-reaa-declaration',
      office: REGIONAL_MEMBER,
      contest: { date: '2024-10-01', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-08-02', withdrawalDeadline: '2024-08-14' }],
      quote:
        '08/02/2024 | Deadline for Candidates to file for 24REAA | 08/14/2024 | Withdrawal deadline for REAA candidates.',
    },
    {
      id: 'ak-2024-reaa-write-in',
      office: REGIONAL_MEMBER,
      contest: { date: '2024-10-01', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-09-26' }],
      quote: '09/26/2024 | Deadline for write-in candidate to submit a letter of intent.',
    },
  ],
};
