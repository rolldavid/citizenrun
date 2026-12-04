// The 2025 municipal elections on the Secretary of State's 2025 Elections Calendar: the primaries
// of April 1, the second primaries of April 22, the general election of June 3, and the qualifying
// deadline of January 31 for party and independent candidates.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

const ELECTION_DAYS =
  'APRIL 1st PRIMARY ELECTION DAY. Polling places are open from 7:00 a.m. until 7:00 p.m. (Miss. Code Ann. §§ 23-15-171 and 23-15-541) 22nd PRIMARY RUNOFF ELECTION DAY : Polling places must be open from 7:00 a.m. until 7:00 p.m. (Miss Code Ann. § 23-15-541). JUNE 3rd GENERAL ELECTION DAY FOR MUNICIPALITIES: Polling places must be open from 7:00 a.m. until 7:00 p.m.';
const QUALIFYING =
  '31st Qualifying Deadline, 5:00 p.m.: Party primary and independent candidates for municipal office. (Miss. Code Ann. §§ 23-15-309 and 23-15-361)';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2025 Elections Calendar',
    url: 'https://www.sos.ms.gov/content/documents/elections/2025%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'c0ff3a655ece19c2c0f40bb94f886625aeb6044762f6ecd84cf747b0447068ab',
  },
  contests: municipalContests(
    2025,
    { primary: '2025-04-01', secondPrimary: '2025-04-22', general: '2025-06-03' },
    ELECTION_DAYS,
  ),
  cases: qualifyingCases(
    2025,
    { primary: '2025-04-01', general: '2025-06-03', deadline: '2025-01-31', hour: '17:00' },
    QUALIFYING,
  ),
};
