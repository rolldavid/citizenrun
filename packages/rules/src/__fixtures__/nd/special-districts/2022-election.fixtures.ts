// The 2022 elections of the family's boards, as the Secretary of State's 2022 calendar publishes
// the June and November days and the county and city candidates' petition deadline. The calendar
// files the supervisors' petitions with the county candidates' in April; the 2026 guide, the
// newest, files them sixty-four days before the general election as 4.1-20-16 reads, so the 2022
// supervisor deadline is earlier practice and not a case (D-962).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { FARGO_PARK_COMMISSIONER, SOIL_SUPERVISOR, SWA_BOWMAN_DIRECTOR } from './offices.ts';

const JUNE =
  'June Election .......................................................................................... Tuesday, June 14, 2022 Federal, Statewide, District, and County Office Primary';
const CITY =
  'City Elections .......................................................................................... Tuesday, June 14, 2022';
const GENERAL =
  'General Election .............................................................................. Tuesday, November 8, 2022';
const COUNTY_PETITIONS =
  'Petitions may not be filed earlier than January 3, 2022 and must be in the physical possession of the County Auditor no later than 4:00 p.m. on the 64th day before the election. NDCC §§ 16.1-11-11, 16.1-11-15, 61-24-03, 61-24.5-06 and 4.1-20-16. … Last day to file petitions .............................................. 4:00 p.m., Monday, April 11, 2022';
const CITY_PETITIONS =
  'Earliest day to begin circulating petitions .............................. Saturday, January 1, 2022 … Last day to file petitions .............................................. 4:00 p.m., Monday, April 11, 2022';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'nd-2022-contests-swa-bowman-director',
      office: SWA_BOWMAN_DIRECTOR,
      year: 2022,
      expect: [{ date: '2022-06-14', kind: 'primary', party: null }],
      quote: JUNE,
    },
    {
      id: 'nd-2022-contests-fargo-park-commissioners',
      office: FARGO_PARK_COMMISSIONER,
      year: 2022,
      expect: [{ date: '2022-06-14', kind: 'general', party: null }],
      quote: CITY,
    },
    {
      id: 'nd-2022-contests-soil-supervisors',
      office: SOIL_SUPERVISOR,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'nd-2022-primary-swa-bowman-director',
      office: SWA_BOWMAN_DIRECTOR,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-04-11',
          closesTime: '16:00',
          petitionDue: '2022-04-11',
        },
      ],
      quote: COUNTY_PETITIONS,
    },
    {
      id: 'nd-2022-city-fargo-park-commissioners',
      office: FARGO_PARK_COMMISSIONER,
      contest: { date: '2022-06-14', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2022-04-11',
          closesTime: '16:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-04-11',
        },
      ],
      quote: CITY_PETITIONS,
    },
  ],
};
