// The May 20, 2025 election, the last under the text chapter 113 of 2025 replaced: petitions close
// on the ninth Friday, write-in declarations on the eighth, and withdrawal 46 days before. The
// Secretary of State's 2025 calendar as the Canyon County elections office publishes it.
import type { RulesFixture } from '../../../types.ts';
import { WATER_SEWER_DIRECTOR } from './offices.ts';

const FILING =
  'Mar. 21 Nonpartisan Candidate Filing Deadline: Petitions must be filed by 5 p.m. — with the clerk of the political subdivision — to nominate political subdivision candidates — for the May 20 election. [§34-1404, Idaho Code]';
const WRITE_IN =
  'Mar. 28 Nonpartisan Write-In Candidates: Deadline for write-in candidates to file a declaration of intent with the clerk of the political subdivision for the May 20 election. [§34-1407, Idaho Code]';
const WITHDRAWAL =
  'Apr. 4 Candidate Withdrawal Deadline: Last day nonpartisan candidates can withdraw from the May 20 election. [§34-1405A, Idaho Code]';
const ELECTION_DAY =
  'May 20 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';

const MAY_2025 = { date: '2025-05-20', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State: 2025 Election Calendar, published by the Canyon County elections office',
    url: 'https://elections.canyoncounty.id.gov/wp-content/uploads/2025/01/2025-Election-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '568fb7329c6eb157957b375d8942dde46b1da95e9763ab149f21c04ca013fda8',
  },
  contests: [
    {
      id: 'id-2025-contests-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      year: 2025,
      expect: [MAY_2025],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'id-2025-may-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      contest: MAY_2025,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2025-03-21',
          closesTime: '17:00',
          withdrawalDeadline: '2025-04-04',
        },
        { track: 'write_in', closesOn: '2025-03-28' },
      ],
      quote: `${FILING} … ${WRITE_IN} … ${WITHDRAWAL}`,
    },
  ],
};
