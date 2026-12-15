// The 2024 special district qualifying period and general election as the Division of Elections'
// 2024-2025 calendar publishes them: qualifying from noon June 10 to noon June 14, petitions due
// May 13, the general election on November 5.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, qualifyingCase } from './calendars.ts';
import { FIRE_COMMISSIONER, MOSQUITO_COMMISSIONER, SOIL_SUPERVISOR } from './offices.ts';

const GENERAL = 'GENERAL ELECTION DAY November 5, 2024';
const QUALIFYING =
  'State Senator, State Representative, County Office and Special Districts Noon, June 10, 2024 - Noon, June 14, 2024 … May 13 (Mon) Deadline for state senator, state representative, multicounty, county and district candidates (other than judicial, state attorney or public defender candidates) seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections';
const PERIOD = {
  general: '2024-11-05',
  opensOn: '2024-06-10',
  closesOn: '2024-06-14',
  petitionDue: '2024-05-13',
} as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'fl-2024-contests-fire-commissioners',
      office: FIRE_COMMISSIONER,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: GENERAL,
    },
    {
      id: 'fl-2024-contests-mosquito-commissioners',
      office: MOSQUITO_COMMISSIONER,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    qualifyingCase('fl-2024-general-fire-commissioners', FIRE_COMMISSIONER, PERIOD, QUALIFYING),
    qualifyingCase('fl-2024-general-soil-supervisors', SOIL_SUPERVISOR, PERIOD, QUALIFYING),
    qualifyingCase(
      'fl-2024-general-mosquito-commissioners',
      MOSQUITO_COMMISSIONER,
      PERIOD,
      QUALIFYING,
    ),
  ],
};
