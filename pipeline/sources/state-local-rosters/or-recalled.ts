// Verified Oregon recalled local officials excluded from state directories and rosters so
// recalled holders never stand as sitting officials after removal by voters.
import { nameKey } from '@citizenrun/shared';
import type { DirectoryUnitKind } from './types.ts';

export type OrRecalledOfficial = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officePattern: RegExp;
  readonly recalledNameKey: string;
  readonly recalledOn: string;
  readonly sourceUrl: string;
};

/**
 * Verified Oregon local recalls:
 * - Prairie City Mayor Ed Clark, recalled October 7, 2025 (219 yes / 106 no, certified by Grant
 *   County Clerk).
 * - Lake County School District #7 Director, Position 2, Amanda O'Bryan, recalled October 13, 2026
 *   (897 yes of 1,179 ballots, Lake County Clerk recall election).
 */
export const OR_RECALLED_OFFICIALS: readonly OrRecalledOfficial[] = Object.freeze([
  {
    unitName: 'prairie city',
    unitKind: 'city',
    officePattern: /\bmayor\b/iu,
    recalledNameKey: nameKey('Ed', 'Clark') ?? 'ed|clark',
    recalledOn: '2025-10-07',
    sourceUrl:
      'https://grantcountyoregon.net/DocumentCenter/View/2343/Certified-Election-Results-10-07-2025-Recall',
  },
  {
    unitName: 'lake county school district 7',
    unitKind: 'school_district',
    officePattern: /\b(?:school\s+board|director|position\s*2)\b/iu,
    recalledNameKey: nameKey('Amanda', "O'Bryan") ?? 'amanda|obryan',
    recalledOn: '2026-10-13',
    sourceUrl: 'https://www.lakecountyor.org/government/recall_election_10-13-2026.php',
  },
]);

function normalizeOrUnitName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/#/gu, '')
    .replace(/\bno\.?\s*/gu, '')
    .replace(/\s+/gu, ' ');
}

/**
 * True when `(unitName, unitKind, officeTitle, first, last)` matches a verified recalled Oregon
 * official who was removed by voters and must never stand as a sitting holder.
 */
export function isOrRecalledOfficial(input: {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly first: string | null;
  readonly last: string | null;
  readonly readOn?: string | null;
}): boolean {
  const personKey = nameKey(input.first, input.last);
  if (personKey === '') return false;
  const normUnit = normalizeOrUnitName(input.unitName);
  return OR_RECALLED_OFFICIALS.some((entry) => {
    if (entry.unitKind !== input.unitKind) return false;
    if (entry.recalledNameKey !== personKey) return false;
    if (input.readOn !== undefined && input.readOn !== null && input.readOn < entry.recalledOn) {
      return false;
    }
    if (normUnit !== entry.unitName && !normUnit.startsWith(`${entry.unitName} `)) {
      return false;
    }
    return entry.officePattern.test(input.officeTitle);
  });
}
