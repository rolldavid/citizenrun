// The contest inventory (PIPE-contest-inventory, D-942 O-B): one row per local body seat the
// published rules place, built from the contests the results sources name. Pure: the stage reads
// the sources and writes the rows.
import {
  ElectionKindSchema,
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { ElectionKind } from '@citizenrun/shared';
import { z } from 'zod';
import { placeGroup } from './resolve.ts';
import type { UnitIndexEntry } from './resolve.ts';
import type { LocalContestRule } from './rules.ts';

/** The newest contests a row keeps. */
export const INVENTORY_CONTESTS_MAX = 20;

export const InventoryContestSchema = z.strictObject({
  source: z.string(),
  election_date: IsoDateSchema,
  kind: ElectionKindSchema,
  office_text: z.string().max(300),
  district_text: z.string().max(200).nullable(),
  source_url: SafeUrlSchema,
});
export type InventoryContest = z.infer<typeof InventoryContestSchema>;

export const InventoryRowSchema = z.strictObject({
  key: z.string().max(300),
  state: StateCodeSchema,
  jurisdiction_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  label: z.string().max(60).nullable(),
  title: z.string().max(200),
  body_text: z.string().max(300),
  magnitudes: z.array(z.int().min(1).max(50)).max(10),
  special_only: z.boolean(),
  contests: z.array(InventoryContestSchema).min(1).max(INVENTORY_CONTESTS_MAX),
  first_seen: IsoDateSchema,
  last_seen: IsoDateSchema,
});
export type InventoryRow = z.infer<typeof InventoryRowSchema>;

/** One contest as a source names it: a group of MEDSL rows or one export tally. */
export type ContestGroup = {
  readonly source: string; // `medsl` or the results source id
  readonly electionDate: string;
  readonly kind: ElectionKind;
  readonly special: boolean;
  readonly officeText: string;
  readonly districtText: string | null;
  readonly jurisdictionText: string | null;
  readonly countyFips: string | null;
  readonly magnitude: number | null;
  readonly sourceUrl: string;
  readonly rows: number;
};

export type UnplacedReason = 'no_rule' | 'unit_not_found' | 'unit_ambiguous' | 'label_unreadable';
export type Unplaced<G = ContestGroup> = { readonly group: G; readonly reason: UnplacedReason };

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A seat label in title case: each word's first letter upper case; a word with a digit as written. */
function titleCaseLabel(label: string): string {
  return label
    .split(' ')
    .map((word) =>
      /\d/.test(word) ? word : `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`,
    )
    .join(' ');
}

/** Newest first, then by source id. */
function contestOrder(a: InventoryContest, b: InventoryContest): number {
  return byteOrder(b.election_date, a.election_date) || byteOrder(a.source, b.source);
}

type Placed = {
  readonly rule: LocalContestRule;
  readonly unit: UnitIndexEntry;
  readonly label: string | null;
  readonly groups: ContestGroup[];
};

/**
 * The inventory of one state (PIPE-contest-inventory steps 2 to 6): one row per unit, office type
 * and seat label, sorted by key, and every group the rules do not place with its reason.
 */
export function buildInventory(
  groups: readonly ContestGroup[],
  rules: readonly LocalContestRule[],
  units: readonly UnitIndexEntry[],
  state: string,
): { readonly rows: readonly InventoryRow[]; readonly unplaced: readonly Unplaced[] } {
  const byKey = new Map(units.map((unit) => [unit.key, unit]));
  const placed = new Map<string, Placed>();
  const unplaced: Unplaced[] = [];
  for (const group of groups) {
    const result = placeGroup(group, rules, units, state);
    if ('reason' in result) {
      unplaced.push(result);
      continue;
    }
    const unit = byKey.get(result.unitKey);
    if (unit === undefined) continue; // placeGroup returns a unit of `units` only
    const entry = placed.get(result.key);
    if (entry === undefined) {
      placed.set(result.key, { rule: result.rule, unit, label: result.label, groups: [group] });
    } else {
      entry.groups.push(group);
    }
  }
  // A county report may give the council as a whole, without separating the districts.
  // Preserve that office and its result joins. A numbered archive entry on the same unit
  // could otherwise give a second office for the same seat (Dublin, Livermore, Pleasanton).
  if (state === 'CA') {
    const whole = new Set(
      [...placed.values()]
        .filter((entry) => entry.rule.office_type_id === 'city-council' && entry.label === null)
        .map((entry) => entry.unit.key),
    );
    for (const [key, entry] of placed) {
      if (
        entry.rule.office_type_id !== 'city-council' ||
        entry.label === null ||
        !whole.has(entry.unit.key)
      )
        continue;
      const keep: ContestGroup[] = [];
      for (const group of entry.groups) {
        if (group.source === 'ca-ceda-city-results')
          unplaced.push({ group, reason: 'unit_ambiguous' });
        else keep.push(group);
      }
      if (!keep.length) placed.delete(key);
      else placed.set(key, { ...entry, groups: keep });
    }
  }
  const rows: InventoryRow[] = [];
  for (const [key, entry] of placed) {
    const contests = new Map<string, InventoryContest>();
    for (const group of entry.groups) {
      const contest: InventoryContest = {
        source: group.source,
        election_date: group.electionDate,
        kind: group.kind,
        office_text: group.officeText,
        district_text: group.districtText,
        source_url: group.sourceUrl,
      };
      // One contest written in several places (a county's rows each) is one contest.
      contests.set(JSON.stringify(contest), contest);
    }
    const ordered = [...contests.values()].sort(contestOrder);
    const dates = entry.groups.map((group) => group.electionDate).sort(byteOrder);
    const magnitudes = [
      ...new Set(
        entry.groups
          .map((group) => group.magnitude)
          .filter((magnitude): magnitude is number => magnitude !== null),
      ),
    ].sort((a, b) => a - b);
    const newest = ordered[0];
    const first = dates[0];
    const last = dates.at(-1);
    if (newest === undefined || first === undefined || last === undefined) continue;
    rows.push({
      key,
      state,
      jurisdiction_key: entry.unit.key,
      office_type_id: entry.rule.office_type_id,
      label: entry.label,
      title:
        entry.label === null
          ? `${entry.unit.name} ${entry.rule.title}`
          : `${entry.unit.name} ${entry.rule.title}, ${titleCaseLabel(entry.label)}`,
      body_text: newest.office_text,
      magnitudes,
      special_only: entry.groups.every((group) => group.special),
      contests: ordered.slice(0, INVENTORY_CONTESTS_MAX),
      first_seen: first,
      last_seen: last,
    });
  }
  rows.sort((a, b) => byteOrder(a.key, b.key));
  return { rows, unplaced };
}
