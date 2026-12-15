// The 2026 annual school election, held with the March 3 preferential primary, and its runoff with
// the November 3 general (Act 503 of 2025). The filing deadline, November 11, 2025, was Veterans
// Day and moved to the next business day (Ark. Code § 7-1-108).
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Arkansas Secretary of State: 2026 Election Dates and Election Calendar (Rev. June 2025)',
    url: 'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._6-2025_.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'e4ffb262ddc14d741f0f67f852ed0572d99f4bd1bb4de5b78f97d65d294aaf89',
  },
  contests: [
    {
      id: 'ar-2026-contests-school',
      office: BOARD_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-03-03', kind: 'general', party: null },
        { date: '2026-11-03', kind: 'general_runoff', party: null },
      ],
      quote:
        'MARCH 3, 2026 … Annual School Election Ark. Code § 6-14-102(a)(1)(A); Act 503 of 2025 … NOVEMBER 3, 2026 … Annual School Runoff Election Ark. Code § 6-14-121(a)(3), Act 503 of 2025',
    },
  ],
  cases: [
    {
      id: 'ar-2026-school',
      office: BOARD_MEMBER,
      contest: { date: '2026-03-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-11-03',
          closesOn: '2025-11-12',
          closesTime: '12:00',
          petitionOpens: '2025-08-14',
        },
      ],
      quote:
        'August 14, 2025 – Thursday 90 DAYS PRIOR TO THE ANNUAL SCHOOL ELECTION FILING DEADLINE First day for candidates filing by petition to circulate petitions for Annual School Election. … November 3, 2025 – Monday … BEGIN: CANDIDATE FILING FOR THE ANNUAL SCHOOL ELECTION 12:00 Noon – First day a candidate filing by petition can file a petition, political practices pledge, and affidavit of eligibility with the county clerk. … November 11, 2025 – Tuesday* … DEADLINE: CANDIDATE FILING FOR ANNUAL SCHOOL ELECTION 12:00 Noon – Deadline for a candidate filing by petition to file a petition of candidacy, affidavit of eligibility, and political practices pledge with the county clerk for the Annual School Election held in March. … The actual deadline will be Wednesday, November 12, 2025.',
    },
  ],
};
