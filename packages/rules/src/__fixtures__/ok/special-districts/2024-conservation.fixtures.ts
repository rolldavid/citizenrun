// The 2024 conservation district director election (position 2), from the Conservation
// Commission's notice.
import { conservationFixture } from './conservation.ts';

export const fixture = conservationFixture({
  year: 2024,
  position: 2,
  url: 'https://conservation.ok.gov/?p=12469',
  sha256: 'c60a0717230452b3de0bc47552701fb8516c576f6c8df9143570a5f2f8377589',
  election: '2024-06-04',
  opensOn: '2024-05-01',
  closesOn: '2024-05-14',
  electionQuote:
    'Elections for district director position #2 will take place in each local conservation district on June 4, 2024.',
  filingQuote: 'Filing period is open May 1, 2024 through May 14, 2024.',
});
