// The June 2, 2026 primary's write-in deadline, as the Secretary of State's 2026 calendar
// publishes it: 5 p.m. on Wednesday March 4, the 90th day before the primary (13-10-211(1) as
// Ch. 643, L. 2025 amended it), the day candidate filing closes (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { STATE_REPRESENTATIVE, commissioner, senator } from './offices.ts';

const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Wednesday, March 4 Candidate filing closes – 5:00 p.m. DEADLINE. Candidate filing closes for write-in candidates for the primary – 5:00 p.m. DEADLINE.';

const OFFICES = [
  ['commissioner-district-1', commissioner(1)],
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2026-primary-${name}-write-in`,
    office,
    contest: PRIMARY,
    expect: [{ track: 'write_in', closesOn: '2026-03-04', closesTime: '17:00' }],
    quote: QUOTE,
  })),
};
