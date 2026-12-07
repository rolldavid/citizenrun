// The May 10, 2022 primary election: conservation district supervisors on the nonpartisan ballot,
// from the Secretary of State's 2022 elections calendar (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { CABELL_SUPERVISORS } from './offices.ts';

const ELECTED = 'PRIMARY ELECTION – May 10, 2022 … • Conservation District Supervisor';
export const FILING_2022 =
  'January 10 - January 29, 2022 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding primary election';
const WRITE_IN =
  'March 22, 2022 Write-In Candidate Filing Deadline for Election of ONLY Nonpartisan offices: 1. Any unexpired judicial races 2. Board of Education Member 3. Soil Conservation District Supervisor';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State: 2022 Elections Calendar (web.archive.org capture 20211005133428)',
    url: 'https://sos.wv.gov/elections/Documents/West%20Virginia%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '77e59087887af38e05817fae4226a45483c0df757227aaaba6f5f9833d32d591',
  },
  contests: [
    {
      id: 'wv-2022-contests-cabellSupervisors',
      office: CABELL_SUPERVISORS,
      year: 2022,
      expect: [{ date: '2022-05-10', kind: 'general', party: null }],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'wv-2022-primary-cabellSupervisors-nonpartisan',
      office: CABELL_SUPERVISORS,
      contest: { date: '2022-05-10', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2022-01-10', closesOn: '2022-01-29' }],
      quote: FILING_2022,
    },
    {
      id: 'wv-2022-primary-cabellSupervisors-write-in',
      office: CABELL_SUPERVISORS,
      contest: { date: '2022-05-10', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-03-22' }],
      quote: WRITE_IN,
    },
  ],
};
