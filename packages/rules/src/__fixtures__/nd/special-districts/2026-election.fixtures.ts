// The 2026 elections of the family's boards, as the Secretary of State's 2026 guide publishes the
// June and November days, the county and city candidates' petition deadline, and the deadline of
// the general election only offices, sixty-four days before the general election, which the
// supervisors' petitions take (4.1-20-16).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { FARGO_PARK_COMMISSIONER, SOIL_SUPERVISOR, SWA_BOWMAN_DIRECTOR } from './offices.ts';

const JUNE =
  'City Elections Tuesday, June 9, 2026 Cities with home rule charters may have different election dates Primary Election Tuesday, June 9, 2026 Federal, Statewide, District, and County Office Primary';
const GENERAL =
  'General Election Tuesday, November 3, 2026 Federal, Statewide, District, and County Office General';
const COUNTY_PETITIONS =
  'Candidates must file the Petition/Certificate of Nomination, an Affidavit of Candidacy, as well as their Statement of Interests with the County Auditor, before 4 p.m. on the 64th day before the election. … Last Day to File Petitions 4 p.m., Monday, April 6, 2026';
const CITY_PETITIONS =
  'Earliest Day to Begin Circulating Petitions Thursday, January 1, 2026 … Last Day to File Petitions 4 p.m., Monday, April 6, 2026';
export const SUPERVISOR_PETITIONS_2026 =
  'Supervisor, Soil Conservation District (General Election Only) 6-Year Term … EVENT – General Election Only DATE … Last Day to File Petitions 4 p.m., Monday, August 31, 2026 General Election Day Tuesday, November 3, 2026';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'nd-2026-contests-swa-bowman-director',
      office: SWA_BOWMAN_DIRECTOR,
      year: 2026,
      expect: [{ date: '2026-06-09', kind: 'primary', party: null }],
      quote: JUNE,
    },
    {
      id: 'nd-2026-contests-fargo-park-commissioners',
      office: FARGO_PARK_COMMISSIONER,
      year: 2026,
      expect: [{ date: '2026-06-09', kind: 'general', party: null }],
      quote: JUNE,
    },
    {
      id: 'nd-2026-contests-soil-supervisors',
      office: SOIL_SUPERVISOR,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'nd-2026-primary-swa-bowman-director',
      office: SWA_BOWMAN_DIRECTOR,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-04-06',
          closesTime: '16:00',
          petitionDue: '2026-04-06',
        },
      ],
      quote: COUNTY_PETITIONS,
    },
    {
      id: 'nd-2026-city-fargo-park-commissioners',
      office: FARGO_PARK_COMMISSIONER,
      contest: { date: '2026-06-09', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-04-06',
          closesTime: '16:00',
          petitionOpens: '2026-01-01',
          petitionDue: '2026-04-06',
        },
      ],
      quote: CITY_PETITIONS,
    },
    {
      id: 'nd-2026-general-soil-supervisors',
      office: SOIL_SUPERVISOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-08-31',
          closesTime: '16:00',
          petitionDue: '2026-08-31',
        },
      ],
      quote: SUPERVISOR_PETITIONS_2026,
    },
  ],
};
