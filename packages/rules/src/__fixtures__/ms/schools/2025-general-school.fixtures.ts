// The school district offices of the November 4, 2025 general election: 105 to 75 days before the general (Miss. Code Ann. §§ 37-5-9, 37-7-225 as amended by Laws 2025, S.B. 2659); runoff four weeks after (Laws 2024, S.B. 2144).
import type { RulesFixture } from '../../../types.ts';
import { CONSOLIDATED_TRUSTEE, COUNTY_BOARD_MEMBER } from './offices.ts';

const ELECTIONS =
  'General/Special Election Day … Tuesday, November 4, 2025 … General/Special Runoff Election Day … Tuesday, December 2, 2025';
const QUALIFYING =
  'School District Offices: … Qualifying Period Begins … Tuesday, July 22, 2025 … Qualifying Deadline … 5:00 p.m., Thursday, August 21, 2025';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2025 Candidate Qualifying Guide (revised)',
    url: 'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2025%20Candidate%20Qualifying%20Guide_revised.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd4e984b220d029f5e2e6bf4664ce251b1dd375edeec3b5ba6f8a28082d7c5a93',
  },
  contests: [
    {
      id: 'ms-2025-contests-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      year: 2025,
      expect: [
        { date: '2025-11-04', kind: 'general', party: null },
        { date: '2025-12-02', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'ms-2025-contests-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      year: 2025,
      expect: [
        { date: '2025-11-04', kind: 'general', party: null },
        { date: '2025-12-02', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ms-2025-general-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2025-07-22', closesOn: '2025-08-21', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2025-general-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2025-07-22', closesOn: '2025-08-21', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
  ],
};
