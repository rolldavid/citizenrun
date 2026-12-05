// The election commissioners of supervisors Districts One, Three and Five at the 2024 general
// election, as the Secretary of State's 2024 Candidate Qualifying Guide gives their election days
// and qualifying deadline (PIPE-rules-fixtures).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMISSIONER_DISTRICT_1, COMMISSIONER_DISTRICT_2 } from './offices.ts';

const CALENDAR =
  'General/Special Election Day ... Tuesday, November 5, 2024 General/Special Runoff Election Day ... Tuesday, November 26, 2024';
const QUALIFYING =
  'County Election Commissioner (Districts 1, 3, & 5) Qualifying Period Begins ... Tuesday, January 2, 2024 Qualifying Period Ends ... 5:00 p.m., Thursday, February 1, 2024';

const GENERAL: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State, 2024 Candidate Qualifying Guide (revised August 26, 2024)',
    url: 'https://www.sos.ms.gov/content/documents/elections/2024%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: '9ec108a3f4067fe799af7ae40c4f256d38ecc66df9010c3c450eb91f7022dab5',
  },
  contests: [
    {
      id: 'ms-2024-election-commissioner-district-1',
      office: COMMISSIONER_DISTRICT_1,
      year: 2024,
      expect: [GENERAL, { date: '2024-11-26', kind: 'general_runoff', party: null }],
      quote: `${QUALIFYING} ${CALENDAR}`,
    },
    {
      id: 'ms-2024-election-commissioner-district-2-not-up',
      office: COMMISSIONER_DISTRICT_2,
      year: 2024,
      expect: [],
      quote: QUALIFYING,
    },
  ],
  cases: [
    {
      id: 'ms-2024-general-election-commissioner-district-1',
      office: COMMISSIONER_DISTRICT_1,
      contest: GENERAL,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2024-02-01',
          closesTime: '17:00',
          petitionDue: '2024-02-01',
        },
      ],
      quote: QUALIFYING,
    },
  ],
};
