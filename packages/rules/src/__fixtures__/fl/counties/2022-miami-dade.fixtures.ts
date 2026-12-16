// The Miami-Dade Elections Department's summary of 2022 qualifying information: the even-numbered
// county commission districts qualify from 8:00 am May 31 to noon June 14, 2022 (Home Rule Charter
// s. 3.04(A)), for the August 23 primary.
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_2022, nonpartisanCase } from './calendars.ts';
import { MIAMI_DADE_COMMISSIONER_DISTRICT_2 } from './offices.ts';

const COMMISSIONER =
  'COUNTY COMMISSIONER (Nonpartisan, Even-Numbered District Seats) 4 years (11/22/22 - 11/17/26) Tuesday, 05/31/22 (8:00 am) through Tuesday, 06/14/22 (noon)';

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_2022,
  contests: [],
  cases: [
    nonpartisanCase(
      'fl-2022-miami-dade-commissioner-district-2-primary',
      MIAMI_DADE_COMMISSIONER_DISTRICT_2,
      { primary: '2022-08-23', opensOn: '2022-05-31', closesOn: '2022-06-14' },
      COMMISSIONER,
    ),
  ],
};
