// The 2022 special district qualifying period and general election as the Division of Elections'
// 2022-2023 calendar publishes them: qualifying from noon June 13 to noon June 17, petitions due
// May 16, the general election on November 8.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, qualifyingCase } from './calendars.ts';
import { FIRE_COMMISSIONER, SOIL_SUPERVISOR } from './offices.ts';

const GENERAL = 'General Election Day November 8, 2022';
const QUALIFYING =
  'State Senator, State Representative, County Office, and Multi-Special Districts Noon, June 13 - Noon, June 17 … May 16 (Mon) Deadline to qualify by petition for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county and district offices';
const PERIOD = {
  general: '2022-11-08',
  opensOn: '2022-06-13',
  closesOn: '2022-06-17',
  petitionDue: '2022-05-16',
} as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'fl-2022-contests-fire-commissioners',
      office: FIRE_COMMISSIONER,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: GENERAL,
    },
    {
      id: 'fl-2022-contests-soil-supervisors',
      office: SOIL_SUPERVISOR,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    qualifyingCase('fl-2022-general-fire-commissioners', FIRE_COMMISSIONER, PERIOD, QUALIFYING),
    qualifyingCase('fl-2022-general-soil-supervisors', SOIL_SUPERVISOR, PERIOD, QUALIFYING),
  ],
};
