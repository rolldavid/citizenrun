// The May 12, 2026 primary election: conservation district supervisors and the Greater Huntington
// Park and Recreation District on the nonpartisan ballot, from the Secretary of State's 2026
// elections calendar, revised July 27, 2026.
import type { RulesFixture } from '../../../types.ts';
import { CABELL_SUPERVISORS, PARK_COMMISSIONERS_2026 } from './offices.ts';

const ELECTED =
  'PRIMARY ELECTION – May 12, 2026 … - Greater Huntington Park & Recreation District - Conservation District Supervisor';
export const FILING_2026 =
  'January 12 - January 31, 2026 Candidate Filing Period Not earlier than 2nd Monday in January and not later than last Saturday in January preceding Primary Election';
const WRITE_IN =
  'March 24, 2026 Write-In Candidate Filing Deadline for Primary Election: • Judicial races • Board of Education Member • Executive committee • Conservation District Supervisor • Greater Huntington Park & Recreation District';
const CONTEST = { date: '2026-05-12', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: 'West Virginia Secretary of State: 2026 Elections Calendar, revised July 27, 2026',
    url: 'https://sos.wv.gov/media/467/download?inline=',
    retrievedOn: '2026-12-07',
    sha256: '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
  },
  contests: [
    {
      id: 'wv-2026-contests-cabellSupervisors',
      office: CABELL_SUPERVISORS,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTED,
    },
    {
      id: 'wv-2026-contests-parkCommissioners',
      office: PARK_COMMISSIONERS_2026,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'wv-2026-primary-cabellSupervisors-nonpartisan',
      office: CABELL_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: '2026-01-12', closesOn: '2026-01-31' }],
      quote: FILING_2026,
    },
    {
      id: 'wv-2026-primary-cabellSupervisors-write-in',
      office: CABELL_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'write_in', closesOn: '2026-03-24' }],
      quote: WRITE_IN,
    },
    {
      id: 'wv-2026-primary-parkCommissioners-nonpartisan',
      office: PARK_COMMISSIONERS_2026,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: '2026-01-12', closesOn: '2026-01-31' }],
      quote: FILING_2026,
    },
    {
      id: 'wv-2026-primary-parkCommissioners-write-in',
      office: PARK_COMMISSIONERS_2026,
      contest: CONTEST,
      expect: [{ track: 'write_in', closesOn: '2026-03-24' }],
      quote: WRITE_IN,
    },
  ],
};
