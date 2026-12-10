// The county offices' 2024-09-03 state primary, as the Secretary of the Commonwealth's "How to Run
// for Office in 2024" page publishes the deadlines of district and county candidates
// (PIPE-rules-fixtures): papers to the local election offices by April 30 and to the Elections
// Division by May 28, at 5 p.m. The page leaves withdrawals to the candidate's guide. One
// party-primary case per partisan county office type the page puts on the 2024 ballot (the
// register of deeds and the county commissioner; no county treasurer was elected).
import type { RulesFixture } from '../../../types.ts';
import { NORFOLK_COMMISSIONER, NORFOLK_REGISTER } from './offices.ts';

const DEADLINES =
  'County Offices Register of Deeds Clerk of Courts County Commissioner … Deadlines are at 5 p.m. unless otherwise noted. … District & County Candidates … Deadline to submit nomination papers to local election offices | Tuesday, April 30, 2024 … Deadline to submit nomination papers to Elections Division | Tuesday, May 28, 2024';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title:
      'Secretary of the Commonwealth of Massachusetts, How to Run for Office in 2024 (web.archive.org capture 20240613184033)',
    url: 'https://www.sec.state.ma.us/divisions/elections/getting-on-the-ballot/how-to-run-for-office.htm',
    retrievedOn: '2026-12-08',
    sha256: 'f5ef84a68ad8b0f5f97096345c4663447d911e3414d63c7f57b1b90a73bb1c74',
  },
  contests: [],
  cases: [NORFOLK_COMMISSIONER, NORFOLK_REGISTER].map((office) => ({
    id: `ma-2024-primary-${office.officeTypeId}`,
    office,
    contest: { date: '2024-09-03', kind: 'primary', party: 'democratic' } as const,
    expect: [
      {
        track: 'party_primary',
        closesOn: '2024-05-28',
        closesTime: '17:00',
        petitionDue: '2024-04-30',
      },
    ],
    quote: DEADLINES,
  })),
};
