// The May 10, 2022 primary election day, on which the county boards of education are elected: the
// Secretary of State's 2022 elections calendar (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, Elections Division, 2022 Elections Calendar, May 10, 2021 (web.archive.org capture 20211005133428)',
    url: 'https://sos.wv.gov/elections/Documents/West%20Virginia%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '77e59087887af38e05817fae4226a45483c0df757227aaaba6f5f9833d32d591',
  },
  contests: [
    {
      id: 'wv-2022-board-of-education',
      office: KANAWHA_BOARD,
      year: 2022,
      expect: [{ date: '2022-05-10', kind: 'general', party: null }],
      quote:
        'PRIMARY ELECTION – May 10, 2022 … Board of Education … May 10, 2022 PRIMARY ELECTION DAY 2nd Tuesday in May of even years.',
    },
  ],
  cases: [
    {
      id: 'wv-2022-primary-kanawhaBoardOfEducation',
      office: KANAWHA_BOARD,
      contest: { date: '2022-05-10', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-10',
          closesOn: '2022-01-29',
          closesTime: '12:00',
          withdrawalDeadline: '2022-02-15',
        },
        { track: 'write_in', closesOn: '2022-03-22' },
      ],
      quote:
        'January 10 - January 29, 2022 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding primary election … County Clerk’s office: 9:00 a.m. until 12:00 p.m. … February 15, 2022 Last Day for Candidate to Withdraw from Primary Election … March 22, 2022 Write-In Candidate Filing Deadline for Election of ONLY Nonpartisan offices: … 2. Board of Education Member',
    },
  ],
};
