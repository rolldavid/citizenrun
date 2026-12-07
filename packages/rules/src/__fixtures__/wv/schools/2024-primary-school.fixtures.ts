// The May 14, 2024 primary election day, on which the county boards of education are elected: the
// Secretary of State's 2024 elections calendar (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, Elections Division, 2024 Elections Calendar, revised May 17, 2024 (web.archive.org capture 20240528171520)',
    url: 'https://sos.wv.gov/elections/Documents/West%20Virginia%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '0dd09f4b38107c2d2f638d461a3a5ec39cd65bcb1fe0cee8e20b4385a8725626',
  },
  contests: [
    {
      id: 'wv-2024-board-of-education',
      office: KANAWHA_BOARD,
      year: 2024,
      expect: [{ date: '2024-05-14', kind: 'general', party: null }],
      quote:
        'PRIMARY ELECTION – May 14, 2024 … Board of Education … May 14, 2024 PRIMARY ELECTION DAY second Tuesday in May of even years.',
    },
  ],
  cases: [
    {
      id: 'wv-2024-primary-kanawhaBoardOfEducation',
      office: KANAWHA_BOARD,
      contest: { date: '2024-05-14', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-08',
          closesOn: '2024-01-27',
          closesTime: '12:00',
          withdrawalDeadline: '2024-02-13',
        },
        { track: 'write_in', closesOn: '2024-03-26' },
      ],
      quote:
        'January 8 - January 27, 2024 Candidate Filing Period Not earlier than second Monday in January and not later than last Saturday in January preceding primary election … County Clerk’s office: 9:00 a.m. until 12:00 p.m. … February 13, 2024 Last Day for Candidate to Withdraw from Primary Election … March 26, 2024 Write-In Candidate Filing Deadline for Election of ONLY Nonpartisan offices: … 1. Board of Education Member',
    },
  ],
};
