// The 2024 elections of the family's boards, as the Secretary of State's 2024 calendar publishes
// the June and November days and the county and city candidates' petition deadline. Adams County
// and one Dickinson position elected Southwest Water Authority directors in 2024. The supervisors'
// April deadline the calendar prints is earlier practice, as in 2022 (D-962).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import {
  FARGO_PARK_COMMISSIONER,
  SOIL_SUPERVISOR,
  SWA_ADAMS_DIRECTOR,
  SWA_DICKINSON_DIRECTOR,
} from './offices.ts';

const JUNE =
  'June Election .......................................................................................... Tuesday, June 11, 2024 Federal, Statewide, District, and County Office Primary';
const CITY =
  'City Elections .......................................................................................... Tuesday, June 11, 2024';
const GENERAL =
  'General Election .............................................................................. Tuesday, November 5, 2024';
const COUNTY_PETITIONS =
  'Petitions may not be filed earlier than January 2, 2024 and must be in the physical possession of the County Auditor no later than 4:00 p.m. on the 64th day before the election. NDCC §§ 16.1-11-11, 16.1-11-15, 61-24-03, 61-24.5-06 and 4.1-20-16. … Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024';
const CITY_PETITIONS =
  'Earliest day to begin circulating petitions ................................ Monday, January 1, 2024 … Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024';

const CITY_TRACK = {
  track: 'nonpartisan',
  closesOn: '2024-04-08',
  closesTime: '16:00',
  petitionOpens: '2024-01-01',
  petitionDue: '2024-04-08',
} as const;

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nd-2024-contests-swa-adams-director',
      office: SWA_ADAMS_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-06-11', kind: 'primary', party: null }],
      quote: JUNE,
    },
    {
      id: 'nd-2024-contests-swa-dickinson-director',
      office: SWA_DICKINSON_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-06-11', kind: 'general', party: null }],
      quote: CITY,
    },
    {
      id: 'nd-2024-contests-soil-supervisors',
      office: SOIL_SUPERVISOR,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'nd-2024-primary-swa-adams-director',
      office: SWA_ADAMS_DIRECTOR,
      contest: { date: '2024-06-11', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-04-08',
          closesTime: '16:00',
          petitionDue: '2024-04-08',
        },
      ],
      quote: COUNTY_PETITIONS,
    },
    {
      id: 'nd-2024-city-swa-dickinson-director',
      office: SWA_DICKINSON_DIRECTOR,
      contest: { date: '2024-06-11', kind: 'general', party: null },
      expect: [CITY_TRACK],
      quote: CITY_PETITIONS,
    },
    {
      id: 'nd-2024-city-fargo-park-commissioners',
      office: FARGO_PARK_COMMISSIONER,
      contest: { date: '2024-06-11', kind: 'general', party: null },
      expect: [CITY_TRACK],
      quote: CITY_PETITIONS,
    },
  ],
};
