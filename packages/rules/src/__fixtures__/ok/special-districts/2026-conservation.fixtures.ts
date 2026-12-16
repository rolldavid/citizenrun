// The 2026 conservation district director election (position 1), from the Conservation
// Commission's notice.
import { conservationFixture } from './conservation.ts';

export const fixture = conservationFixture({
  year: 2026,
  position: 1,
  url: 'https://conservation.ok.gov/?p=15798',
  sha256: '8682d62925ca5d921d25f7b51c8df9cc9c8b0b37dce11b1bb449a9e8b58362bb',
  election: '2026-06-02',
  opensOn: '2026-05-01',
  closesOn: '2026-05-14',
  electionQuote:
    'Elections for district director position #1 will take place in each local conservation district on June 2, 2026.',
  filingQuote: 'Filing period is open May 1, 2026 through May 14, 2026.',
});
