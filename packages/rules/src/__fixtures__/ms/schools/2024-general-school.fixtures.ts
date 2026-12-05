// The school district offices of the November 5, 2024 general election: 90 to 60 days before the general (Miss. Code Ann. §§ 37-5-9, 37-7-225 before Laws 2025, S.B. 2659); runoff three weeks after.
import type { RulesFixture } from '../../../types.ts';
import { CONSOLIDATED_TRUSTEE, COUNTY_BOARD_MEMBER } from './offices.ts';

const ELECTIONS =
  'General/Special Election Day … Tuesday, November 5, 2024 … General/Special Runoff Election Day … Tuesday, November 26, 2024';
const QUALIFYING =
  'School District Offices: … Qualifying Period Begins … Wednesday, August 7, 2024 … Qualifying Deadline … 5:00 p.m., Friday, September 6, 2024';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2024 Candidate Qualifying Guide (revised August 26, 2024)',
    url: 'https://www.sos.ms.gov/content/documents/elections/2024%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: '9ec108a3f4067fe799af7ae40c4f256d38ecc66df9010c3c450eb91f7022dab5',
  },
  contests: [
    {
      id: 'ms-2024-contests-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      year: 2024,
      expect: [
        { date: '2024-11-05', kind: 'general', party: null },
        { date: '2024-11-26', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'ms-2024-contests-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      year: 2024,
      expect: [
        { date: '2024-11-05', kind: 'general', party: null },
        { date: '2024-11-26', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ms-2024-general-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2024-08-07', closesOn: '2024-09-06', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2024-general-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2024-08-07', closesOn: '2024-09-06', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
  ],
};
