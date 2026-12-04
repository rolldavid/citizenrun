// The school district offices of the November 3, 2026 general election: 105 to 75 days before the general (Miss. Code Ann. §§ 37-5-9, 37-7-225 as amended by Laws 2025, S.B. 2659); runoff four weeks after (Laws 2024, S.B. 2144).
import type { RulesFixture } from '../../../types.ts';
import { CONSOLIDATED_TRUSTEE, COUNTY_BOARD_MEMBER } from './offices.ts';

const ELECTIONS =
  'General/Special Election Day … Tuesday, November 3, 2026 … General/Special Runoff Election Day … Tuesday, December 1, 2026';
const QUALIFYING =
  'School District Offices: … Qualifying Period Begins … Tuesday, July 21, 2026 … Qualifying Deadline … 5:00 p.m., Thursday, August 20, 2026';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2026 Candidate Qualifying Guide (revised 12/2/2025)',
    url: 'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2026%20Candidate%20Qualifying%20Guide%20revised%20and%20final%20for%20pubs.pdf',
    retrievedOn: '2026-12-04',
    sha256: '280b2f098e97c27e916bb9b44fadec2a9e8b02f387b7698cab94b86774bbac89',
  },
  contests: [
    {
      id: 'ms-2026-contests-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-11-03', kind: 'general', party: null },
        { date: '2026-12-01', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'ms-2026-contests-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      year: 2026,
      expect: [
        { date: '2026-11-03', kind: 'general', party: null },
        { date: '2026-12-01', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ms-2026-general-countyBoard',
      office: COUNTY_BOARD_MEMBER,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-07-21', closesOn: '2026-08-20', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2026-general-consolidatedTrustee',
      office: CONSOLIDATED_TRUSTEE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-07-21', closesOn: '2026-08-20', closesTime: '17:00' },
      ],
      quote: QUALIFYING,
    },
  ],
};
