import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_GROUP_B,
  STATE_AUDITOR,
  STATE_TREASURER,
} from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
// 15 June 2024 was a Saturday and 17 June the Juneteenth holiday (Utah Code 63G-1-301).
const UNAFFILIATED_CLOSES = 'June 18, 2024 (5:00 p.m.) Last Day Unaffiliated Candidates can declare candidacy';
const UNAFFILIATED_OPENS =
  'After the required number of signatures are verified, you must declare candidacy with the appropriate filing officer between January 2, 2024 and 5:00 p.m. on June 18, 2024*.';
// 1 September 2024, the 65th day before the general election, was a Sunday and 2 September Labor Day.
const WRITE_IN =
  'The deadline to declare write-in candidacy is 5:00 p.m. on September 3, 2024. Late declarations cannot be accepted.';

const OFFICES = [
  ['governor', GOVERNOR],
  ['attorney-general', ATTORNEY_GENERAL],
  ['auditor', STATE_AUDITOR],
  ['treasurer', STATE_TREASURER],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_B],
] as const;

export const fixture: RulesFixture = {
  state: 'UT',
  source: {
    title: 'State of Utah 2024 Candidate Manual',
    url: 'https://vote.utah.gov/wp-content/uploads/2024/03/2024-Candidate-Manual-Digital-Version-6-1.pdf',
    retrievedOn: '2026-12-04',
    sha256: '186f8bff0f11197a2b4d801206af76d446e4456e83577db112ea439834eadc44',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `ut-2024-general-${name}-unaffiliated`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2024-06-18', closesTime: '17:00' }],
      quote: UNAFFILIATED_CLOSES,
    } as const,
    {
      id: `ut-2024-general-${name}-unaffiliated-opens`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2024-01-02' }],
      quote: UNAFFILIATED_OPENS,
    } as const,
    {
      id: `ut-2024-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-09-03', closesTime: '17:00' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
