// The Manchester City Clerk's election schedules: the municipal primary and general of 2023, 2025
// and 2027, and no municipal election in 2024 or 2026.
import type { RulesFixture } from '../../../types.ts';
import { OFFICES } from './offices.ts';

const office = OFFICES.manchesterWardAlderman;

export const fixture: RulesFixture = {
  state: 'NH',
  source: {
    title: 'City of Manchester, City Clerk: Election Schedules',
    url: 'https://www.manchesternh.gov/Departments/City-Clerk/Voter-Registration-and-Elections/Election-Schedules',
    retrievedOn: '2026-12-16',
    sha256: 'be7d34a74007f8ffc5923f2d074acc5a17aaff4b2d9a30b517e643b5efa87648',
  },
  contests: [
    {
      id: 'nh-2023-manchester-municipal',
      office,
      year: 2023,
      expect: [
        { date: '2023-09-19', kind: 'primary', party: null },
        { date: '2023-11-07', kind: 'general', party: null },
      ],
      quote:
        'Municipal Primary Election - September 19, 2023 Municipal General Election - November 7, 2023',
    },
    {
      id: 'nh-2024-manchester-none',
      office,
      year: 2024,
      expect: [],
      quote:
        'The 2024 Election Schedule: Presidential Primary Election - January 23, 2024 State Primary Election - September 10, 2024 State General Election - November 5, 2024',
    },
    {
      id: 'nh-2025-manchester-municipal',
      office,
      year: 2025,
      expect: [
        { date: '2025-09-16', kind: 'primary', party: null },
        { date: '2025-11-04', kind: 'general', party: null },
      ],
      quote:
        'Municipal Primary Election - September 16, 2025 Municipal General Election - November 4, 2025',
    },
    {
      id: 'nh-2026-manchester-none',
      office,
      year: 2026,
      expect: [],
      quote:
        'The 2026 Election Schedule: State Primary Election - September 8, 2026 State General Election - November 3, 2026',
    },
    {
      id: 'nh-2027-manchester-municipal',
      office,
      year: 2027,
      expect: [
        { date: '2027-09-21', kind: 'primary', party: null },
        { date: '2027-11-02', kind: 'general', party: null },
      ],
      quote:
        'Municipal Primary Election - September 21, 2027 Municipal General Election - November 2, 2027',
    },
  ],
  cases: [],
};
