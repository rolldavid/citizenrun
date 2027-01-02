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
import { isBareSeatLabelKey, labelKey, placeGroup, seatKindPrefix, seatToken } from './resolve.ts';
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
  magnitude: z.int().min(1).max(50).nullable().optional(),
  special: z.boolean().optional(),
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
  readonly countyScoped?: boolean;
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

export type FallbackPlacement = {
  readonly unitKey: string;
  readonly officeTypeId: string;
  readonly label: string | null;
  readonly title: string;
};

type Placed = {
  readonly officeTypeId: string;
  readonly title: string;
  readonly unit: UnitIndexEntry;
  readonly label: string | null;
  readonly groups: ContestGroup[];
};

/**
 * The inventory of one state (PIPE-contest-inventory steps 2 to 6): one row per unit, office type
 * and seat label, sorted by key, and every group the rules do not place with its reason.
 * Joins labels of the same `(unit, office_type_id)` that refer to the same district number or bare
 * letter (for example `003` and `DISTRICT 3`), keeping the key that already has a page when present.
 */
export function buildInventory(
  groups: readonly ContestGroup[],
  rules: readonly LocalContestRule[],
  units: readonly UnitIndexEntry[],
  state: string,
  opts?: {
    readonly existingKeys?: ReadonlySet<string>;
    readonly fallbackPlace?: (
      group: ContestGroup,
      units: readonly UnitIndexEntry[],
      state: string,
    ) => FallbackPlacement | null;
  },
): { readonly rows: readonly InventoryRow[]; readonly unplaced: readonly Unplaced[] } {
  const byKey = new Map(units.map((unit) => [unit.key, unit]));
  const placed = new Map<string, Placed>();
  const unplaced: Unplaced[] = [];
  for (const group of groups) {
    const result = placeGroup(group, rules, units, state);
    if ('reason' in result) {
      if (result.reason !== 'unit_ambiguous' && opts?.fallbackPlace !== undefined) {
        const fallback = opts.fallbackPlace(group, units, state);
        if (fallback !== null) {
          const unit = byKey.get(fallback.unitKey);
          if (unit !== undefined && unit.active) {
            const key = `${state}|${unit.key}|${fallback.officeTypeId}|${fallback.label === null ? 'all' : labelKey(fallback.label)}`;
            const entry = placed.get(key);
            if (entry === undefined) {
              placed.set(key, {
                officeTypeId: fallback.officeTypeId,
                title: fallback.title,
                unit,
                label: fallback.label,
                groups: [group],
              });
            } else {
              entry.groups.push(group);
            }
            continue;
          }
        }
      }
      unplaced.push(result);
      continue;
    }
    const unit = byKey.get(result.unitKey);
    if (unit === undefined) continue; // placeGroup returns a unit of `units` only
    const entry = placed.get(result.key);
    if (entry === undefined) {
      placed.set(result.key, {
        officeTypeId: result.rule.office_type_id,
        title: result.rule.title,
        unit,
        label: result.label,
        groups: [group],
      });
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
        .filter((entry) => entry.officeTypeId === 'city-council' && entry.label === null)
        .map((entry) => entry.unit.key),
    );
    for (const [key, entry] of placed) {
      if (
        entry.officeTypeId !== 'city-council' ||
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
  // Join labels of the same (unit, office_type_id) that refer to the same seat number or bare code
  // (e.g., MEDSL bare `003` and state-export `DISTRICT 3`) when there is at most one explicit seat
  // kind, keeping the key that already has a registered page (else the explicitly labelled key).
  const seatClusters = new Map<string, { key: string; entry: Placed; labelSlug: string }[]>();
  for (const [key, entry] of placed) {
    if (entry.label === null) continue;
    const labelSlug = labelKey(entry.label);
    const token = seatToken(labelSlug);
    if (!/^\d+$/.test(token) && !/^[a-z]$/.test(token)) continue;
    const clusterKey = `${entry.unit.key}|${entry.officeTypeId}|${token}`;
    const list = seatClusters.get(clusterKey) ?? [];
    list.push({ key, entry, labelSlug });
    seatClusters.set(clusterKey, list);
  }
  const existingKeys = opts?.existingKeys;
  for (const cluster of seatClusters.values()) {
    if (cluster.length < 2) continue;
    const explicitKinds = new Set<string>();
    for (const item of cluster) {
      const kind = seatKindPrefix(item.labelSlug);
      if (kind !== null) explicitKinds.add(kind);
    }
    if (explicitKinds.size > 1) continue;
    cluster.sort((a, b) => {
      const aExisting = existingKeys?.has(a.key) === true ? 0 : 1;
      const bExisting = existingKeys?.has(b.key) === true ? 0 : 1;
      if (aExisting !== bExisting) return aExisting - bExisting;
      const aBare = isBareSeatLabelKey(a.labelSlug) ? 1 : 0;
      const bBare = isBareSeatLabelKey(b.labelSlug) ? 1 : 0;
      if (aBare !== bBare) return aBare - bBare;
      return byteOrder(a.key, b.key);
    });
    const [winner, ...rest] = cluster;
    if (winner === undefined) continue;
    for (const loser of rest) {
      winner.entry.groups.push(...loser.entry.groups);
      placed.delete(loser.key);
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
        ...(group.magnitude === null ? {} : { magnitude: group.magnitude }),
        ...(group.special ? { special: true } : {}),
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
      office_type_id: entry.officeTypeId,
      label: entry.label,
      title:
        entry.label === null
          ? `${entry.unit.name} ${entry.title}`
          : `${entry.unit.name} ${entry.title}, ${titleCaseLabel(entry.label)}`,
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

const UNEXPIRED_OR_SHORT_TERM =
  /\b(?:unexpired|short\s+term|ute|fill\s+vacancy|vacancy|2[- ]?year\s+term|two[- ]?year\s+term|partial\s+term)\b/i;

/** True for a regular general-election inventory contest (not special, primary, runoff, or unexpired/short-term). */
export function isRegularInventoryContest(contest: InventoryContest): boolean {
  return (
    contest.special !== true &&
    contest.kind === 'general' &&
    !UNEXPIRED_OR_SHORT_TERM.test(contest.office_text) &&
    (contest.district_text === null || !UNEXPIRED_OR_SHORT_TERM.test(contest.district_text))
  );
}

export type BoardSizePick = {
  readonly size: number;
  readonly basis: 'single_ballot' | 'cycle_sum' | 'district_labels';
  readonly sourceUrl: string;
};

/**
 * Picks one board size from a statutory `legalSizes` list using certified ballot inventory rows
 * for a single unit and office type:
 * - Drops special and unexpired/short-term contests.
 * - For numbered-seat or districted rows (`label !== null`), counts unique regular seat labels
 *   plus any regular at-large seats, accepting the total only when it is in `legalSizes`.
 * - For at-large bodies (`label === null`) with dated regular magnitudes:
 *   1. For half-board staggered elections (`cycleElections === 2`), checks whether one ballot's
 *      "vote for N" uniquely identifies a single size `S` in `legalSizes` (`floor(S/2) === N` or
 *      `ceil(S/2) === N`).
 *   2. Otherwise sums regular magnitudes across `cycleElections` consecutive regular election
 *      dates and accepts the sum only when every window agrees on one size in `legalSizes`.
 * Returns null whenever the evidence is ambiguous or falls outside `legalSizes`.
 */
export function pickBoardSizeFromInventory(
  rows: readonly InventoryRow[],
  legalSizes: readonly number[],
  opts: { readonly cycleElections?: number } = {},
): BoardSizePick | null {
  const allowed = new Set(legalSizes.filter((n) => Number.isInteger(n) && n >= 1));
  if (allowed.size < 2) {
    return null;
  }
  const regularRows = rows.filter((row) => !row.special_only);
  if (regularRows.length === 0) {
    return null;
  }
  const cycleElections = opts.cycleElections ?? 2;

  const isRegularContest = isRegularInventoryContest;

  const districtRows = regularRows.filter((row) => row.label !== null);
  const atLargeRows = regularRows.filter((row) => row.label === null);

  if (districtRows.length > 0) {
    const validDistrictRows = districtRows.filter((row) => row.contests.some(isRegularContest));
    const uniqueLabels = new Set(
      validDistrictRows.map((row) => (row.label ?? '').trim().toLowerCase()).filter(Boolean),
    );
    if (uniqueLabels.size === 0) {
      return null;
    }
    let atLargeSeats = 0;
    if (atLargeRows.length > 0) {
      const atLargeByDate = new Map<string, number>();
      for (const row of atLargeRows) {
        for (const contest of row.contests) {
          if (!isRegularContest(contest) || contest.magnitude == null) continue;
          const prev = atLargeByDate.get(contest.election_date) ?? 0;
          atLargeByDate.set(contest.election_date, Math.max(prev, contest.magnitude));
        }
      }
      const dates = [...atLargeByDate.keys()].sort(byteOrder);
      if (dates.length >= cycleElections) {
        const recent = dates.slice(-cycleElections);
        atLargeSeats = recent.reduce((sum, date) => sum + (atLargeByDate.get(date) ?? 0), 0);
      } else if (dates.length === 1) {
        atLargeSeats = atLargeByDate.get(dates[0] ?? '') ?? 0;
      }
    }
    const total = uniqueLabels.size + atLargeSeats;
    if (!allowed.has(total)) {
      return null;
    }
    const sourceUrl =
      validDistrictRows[0]?.contests.find(isRegularContest)?.source_url ??
      validDistrictRows[0]?.contests[0]?.source_url;
    return sourceUrl === undefined ? null : { size: total, basis: 'district_labels', sourceUrl };
  }

  // At-large body: collect regular dated magnitudes, deduplicated per election date.
  const byDate = new Map<string, { magnitude: number; sourceUrl: string }>();
  for (const row of atLargeRows) {
    for (const contest of row.contests) {
      if (!isRegularContest(contest) || contest.magnitude == null) continue;
      const existing = byDate.get(contest.election_date);
      if (existing === undefined) {
        byDate.set(contest.election_date, {
          magnitude: contest.magnitude,
          sourceUrl: contest.source_url,
        });
      } else if (existing.magnitude !== contest.magnitude) {
        // Disagreement on the same election date: hold rather than guess.
        return null;
      }
    }
  }
  const dated = [...byDate.entries()].sort((a, b) => byteOrder(a[0], b[0]));
  if (dated.length === 0) {
    return null;
  }

  // Try full-cycle sum when enough regular elections are available.
  // If a full cycle's sum is not in the legal list (missing contest or unmodeled term), hold rather
  // than falling back to single-ballot deduction.
  if (dated.length >= cycleElections) {
    const sums = new Set<number>();
    let latestUrl = dated[dated.length - 1]?.[1].sourceUrl ?? '';
    for (let i = 0; i <= dated.length - cycleElections; i += 1) {
      const window = dated.slice(i, i + cycleElections);
      const sum = window.reduce((acc, [, entry]) => acc + entry.magnitude, 0);
      sums.add(sum);
      const last = window[window.length - 1];
      if (last !== undefined) latestUrl = last[1].sourceUrl;
    }
    if (sums.size === 1) {
      const [only] = sums;
      if (only !== undefined && allowed.has(only) && latestUrl !== '') {
        return { size: only, basis: 'cycle_sum', sourceUrl: latestUrl };
      }
    }
    return null;
  }

  // Single-ballot deduction for biennial half-board elections when only one ballot is available.
  if (cycleElections === 2) {
    const deduced = new Set<number>();
    let sourceUrl = '';
    for (const [, entry] of dated) {
      const matching = [...allowed].filter(
        (size) =>
          Math.floor(size / 2) === entry.magnitude || Math.ceil(size / 2) === entry.magnitude,
      );
      if (matching.length === 1 && matching[0] !== undefined) {
        deduced.add(matching[0]);
        sourceUrl = entry.sourceUrl;
      }
    }
    if (deduced.size === 1) {
      const [only] = deduced;
      if (only !== undefined && sourceUrl !== '') {
        return { size: only, basis: 'single_ballot', sourceUrl };
      }
    }
  }

  return null;
}
