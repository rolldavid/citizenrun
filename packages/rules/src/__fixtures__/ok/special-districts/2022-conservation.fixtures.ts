// The 2022 conservation district director election (position 3), from the Conservation
// Commission's notice. May 1, 2022 is a Sunday and May 14 a Saturday: the period opens on Monday
// May 2 and closes on Friday May 13.
import { conservationFixture } from './conservation.ts';

export const fixture = conservationFixture({
  year: 2022,
  position: 3,
  url: 'https://conservation.ok.gov/?p=9841',
  sha256: '96232464891868458e5fa8202da623252bd19a5b81642aa98b85df176769237f',
  election: '2022-06-07',
  opensOn: '2022-05-02',
  closesOn: '2022-05-13',
  electionQuote:
    'Elections for district director position #3 will take place in each local conservation district on June 7, 2022.',
  filingQuote: 'Filing period is open May 2, 2022 through May 13, 2022.',
});
