// The 2025 conservation district director election (position 3), from the Conservation
// Commission's notice.
import { conservationFixture } from './conservation.ts';

export const fixture = conservationFixture({
  year: 2025,
  position: 3,
  url: 'https://conservation.ok.gov/?p=14110',
  sha256: 'dc10812d0f372ce2667c35e445734e02e10ebf886b65b7f293854d0bcd70f227',
  election: '2025-06-03',
  opensOn: '2025-05-01',
  closesOn: '2025-05-14',
  electionQuote:
    'Elections for district director position #3 will take place in each local conservation district on June 3, 2025.',
  filingQuote: 'Filing period is open May 1, 2025 through May 14, 2025.',
});
