// The 2026 general election's independent and write-in filing day, the twenty-third day after the
// 2 June primary (NMSA 1978, §§ 1-8-52(A), 1-8-66(A)), from the Secretary of State's 2026 Primary
// Election Candidate Guide.
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LAND_COMMISSIONER,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  STATE_AUDITOR,
  STATE_TREASURER,
} from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const FILING_DAY =
  'June 25, 2026: INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE';

const OFFICES = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['auditor', STATE_AUDITOR],
  ['treasurer', STATE_TREASURER],
  ['land-commissioner', LAND_COMMISSIONER],
  ['house', REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State 2026 Primary Election Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-Primary-Candidate-Guide_Final-.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a2930bb60f45fe7cc5422d898bf9fcf3b1d81f30c4c9f682ff6d8649448b3787',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `nm-2026-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-06-25',
          closesOn: '2026-06-25',
          closesTime: '17:00',
          petitionDue: '2026-06-25',
        },
      ],
      quote: FILING_DAY,
    } as const,
    {
      id: `nm-2026-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-06-25', closesTime: '17:00' }],
      quote: FILING_DAY,
    } as const,
  ]),
};
