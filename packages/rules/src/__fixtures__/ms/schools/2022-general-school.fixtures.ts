// The school district offices of the November 8, 2022 general election: 90 to 60 days before the general (Miss. Code Ann. §§ 37-5-9, 37-7-225 before Laws 2025, S.B. 2659); runoff three weeks after.
import type { RulesFixture } from '../../../types.ts';
import { CONSOLIDATED_TRUSTEE, COUNTY_BOARD_MEMBER } from './offices.ts';

const ELECTIONS =
  'General/Special Election Day … Tuesday, November 8, 2022 … General/Special Runoff Election Day … Tuesday, November 29, 2022';
const QUALIFYING =
  'School District Offices: … Qualifying Period Begins … Wednesday, August 10, 2022 … Qualifying Deadline … 5:00 p.m., Friday, September 9, 2022';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2022 Candidate Qualifying Guide (revised August 2022)',
    url: 'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2022%20Candidate%20Qualifying%20Guide_FINAL.pdf',
    retrievedOn: '2026-12-04',
    sha256: '15805eeb2d31e090f3899f3f46e7e67d37d1e42741bf8135860f2cecaf72407d',
  },
  contests: [
    {
      id: 'ms-2022-contests-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      year: 2022,
      expect: [
        { date: '2022-11-08', kind: 'general', party: null },
        { date: '2022-11-29', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'ms-2022-contests-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      year: 2022,
      expect: [
        { date: '2022-11-08', kind: 'general', party: null },
        { date: '2022-11-29', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ms-2022-general-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-08-10', closesOn: '2022-09-09', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2022-general-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-08-10', closesOn: '2022-09-09', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
  ],
};
