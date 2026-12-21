// Every fixture of Vermont's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). Town Meeting
// Day and the Australian ballot petition deadline are published for 2024 and 2026 by the Secretary
// of State on hosts in reach; the 2025 calendar is no longer served, so 2025 is a statute case
// (D-967, D-969).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as townMeeting2024 } from './2024-town-meeting.fixtures.ts';
import { fixture as townMeeting2025 } from './2025-town-meeting-statute.fixtures.ts';
import { fixture as townMeeting2026 } from './2026-town-meeting.fixtures.ts';

export const VT_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  townMeeting2024,
  townMeeting2025,
  townMeeting2026,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const VT_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'vt.vt_school_australian.nonpartisan',
    trackSet: 'vt_school_australian',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited:
        'The Secretary of State 2025 Elections Calendar, which outside.vermont.gov no longer serves (404 on 2026-12-15), or any earlier calendar found on an election authority host',
      reason:
        'Two published Secretary of State documents in reach give the petition deadline (2024, 2026); the 2025 statute case makes the third contest year',
      roll: {
        never: true,
        fields: ['closesOn', 'petitionDue'],
        reason:
          'The petition is due on the sixth Monday before the first Tuesday of March, 36 days before it: 24 to 31 January; no federal holiday (Martin Luther King Jr. Day falls on 15 to 21 January) and no Vermont holiday falls on those days, and the section moves the day for none',
      },
    },
  },
];
