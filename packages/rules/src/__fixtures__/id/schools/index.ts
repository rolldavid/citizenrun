// Every fixture of Idaho's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The
// Superintendent of Public Instruction is elected every fourth year, and the Secretary of State's
// calendars before 2026 are no longer on its hosts, so its rules are sparse (D-967, D-969): 2026
// published, 2030 and 2034 statute cases.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as college2024 } from './2024-college.fixtures.ts';
import { fixture as trustee2025 } from './2025-trustee.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';
import { fixture as calendar2027 } from './2027-calendar.fixtures.ts';
import { fixture as superintendent2030 } from './2030-2034-superintendent-statute.fixtures.ts';

export const ID_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  college2024,
  trustee2025,
  calendar2026,
  calendar2027,
  superintendent2030,
];

const AWAITED =
  "The Secretary of State's election calendars of 2022 and 2018 (no longer on its hosts; OI-local-fetches) and the 2030 calendar once published";
const SPARSE_REASON =
  'The office is elected every fourth year and one published calendar is in reach; the 2030 and 2034 statute cases make three contest years';

/** One declaration per (track set, track) pair the fixtures exercise. */
export const ID_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'id.id_school_trustee.nonpartisan',
    trackSet: 'id_school_trustee',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The petition window opens on the twelfth Monday before a Tuesday election held from 2 to 8 November (16 to 22 August) and closes on the tenth Friday (27 August to 2 September); no holiday of 73-108 or of the federal list falls on those days.',
    },
  },
  {
    id: 'id.id_school_trustee.write_in',
    trackSet: 'id_school_trustee',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in declaration is due on the ninth Friday before a Tuesday election held from 2 to 8 November, a Friday from 3 to 9 September; Labor Day is a Monday and no holiday of 73-108 or of the federal list falls on those days.',
    },
  },
  {
    id: 'id.id_school_partisan.party_primary',
    trackSet: 'id_school_partisan',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited: AWAITED,
      reason: SPARSE_REASON,
      // The thirteenth Monday before Tuesday 16 May 2034 is Monday 20 February, Washington's
      // Birthday; the filing opens on Tuesday 21 February (34-116).
      roll: {
        caseId: 'id-2034-superintendent-declaration-statute',
        field: 'opensOn',
        unrolled: '2034-02-20',
        direction: 'next_business_day',
      },
    },
  },
  {
    id: 'id.id_school_partisan.independent',
    trackSet: 'id_school_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited: AWAITED,
      reason: SPARSE_REASON,
      roll: {
        caseId: 'id-2034-superintendent-independent-statute',
        field: 'opensOn',
        unrolled: '2034-02-20',
        direction: 'next_business_day',
      },
    },
  },
  {
    id: 'id.id_school_partisan.write_in',
    trackSet: 'id_school_partisan',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited: AWAITED,
      reason: SPARSE_REASON,
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'The write-in declaration is due on the eleventh Friday before a primary held on the third Tuesday in May (15 to 21 May), a Friday from 1 to 8 March; no holiday of 73-108 or of the federal list falls on those days.',
      },
    },
  },
];
