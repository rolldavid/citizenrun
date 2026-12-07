// The May 14, 2024 primary election: conservation district supervisors and the Greater Huntington
// Park and Recreation District on the nonpartisan ballot, from the Secretary of State's 2024
// elections calendar, revised May 17, 2024 (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { CABELL_SUPERVISORS, PARK_COMMISSIONERS_2024 } from './offices.ts';

const ELECTED =
  'PRIMARY ELECTION – May 14, 2024 … • Greater Huntington Park & Recreation District • Board of Education • Conservation District Supervisor';
export const FILING_2024 =
  'January 8 - January 27, 2024 Candidate Filing Period Not earlier than second Monday in January and not later than last Saturday in January preceding primary election';
const WRITE_IN =
  'March 26, 2024 Write-In Candidate Filing Deadline for Election of ONLY Nonpartisan offices: 1. Judicial races 1. Board of Education Member 2. Conservation District Supervisor 3. Greater Huntington Park & Recreation District';
const CONTEST = { date: '2024-05-14', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State: 2024 Elections Calendar, revised May 17, 2024 (web.archive.org capture 20240528171520)',
    url: 'https://sos.wv.gov/elections/Documents/West%20Virginia%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '0dd09f4b38107c2d2f638d461a3a5ec39cd65bcb1fe0cee8e20b4385a8725626',
  },
  contests: [
    {
      id: 'wv-2024-contests-cabellSupervisors',
      office: CABELL_SUPERVISORS,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTED,
    },
    {
      id: 'wv-2024-contests-parkCommissioners',
      office: PARK_COMMISSIONERS_2024,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'wv-2024-primary-cabellSupervisors-nonpartisan',
      office: CABELL_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: '2024-01-08', closesOn: '2024-01-27' }],
      quote: FILING_2024,
    },
    {
      id: 'wv-2024-primary-cabellSupervisors-write-in',
      office: CABELL_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'write_in', closesOn: '2024-03-26' }],
      quote: WRITE_IN,
    },
    {
      id: 'wv-2024-primary-parkCommissioners-nonpartisan',
      office: PARK_COMMISSIONERS_2024,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: '2024-01-08', closesOn: '2024-01-27' }],
      quote: FILING_2024,
    },
    {
      id: 'wv-2024-primary-parkCommissioners-write-in',
      office: PARK_COMMISSIONERS_2024,
      contest: CONTEST,
      expect: [{ track: 'write_in', closesOn: '2024-03-26' }],
      quote: WRITE_IN,
    },
  ],
};
