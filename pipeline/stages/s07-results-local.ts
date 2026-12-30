// MEDSL `LOCAL` rows to offices (PIPE-results-money results step 2 as D-942 O-B amends it): a local
// contest counts towards an office only when the contest inventory's published rules place it
// (PIPE-contest-inventory steps 2 to 4), and the office is the one stage 4 made for that inventory
// row or the template office of the same unit, type and seat label. Every other LOCAL row is
// reported, never mapped by judgement. The aggregation is stage 7's own; only the lookup differs.
import type { ContestTally } from './s07-results-aggregate.ts';
import { resolveInventoryContest } from './contests/resolve.ts';
import type {
  ContestTitleMismatch,
  InventoryOfficeRef,
  PlaceableGroup,
  UnitIndexEntry,
} from './contests/resolve.ts';
import type { LocalContestRule } from './contests/rules.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import type { MedslLocalRow } from '../sources/medsl-local.ts';

/** What the lookup reads: the state's placing rules, its units and its offices (stage 2 and stage 4). */
export type LocalMapContext = {
  readonly state: string;
  readonly rules: readonly LocalContestRule[];
  readonly units: readonly UnitIndexEntry[];
  readonly offices: readonly InventoryOfficeRef[];
  readonly onTitleMismatch?: (mismatch: ContestTitleMismatch) => void;
};

/** Why a LOCAL row reaches no office: the rules do not place it, or no office stands for its place. */
export type LocalUnmapped = 'local_unplaced' | 'no_office';

export type LocalOffice = { readonly slug: string } | { readonly unmapped: LocalUnmapped };

function collapse(value: string | null): string | null {
  if (value === null) return null;
  const out = value.trim().replace(/\s+/g, ' ');
  return out === '' ? null : out;
}

/** The contest a LOCAL row belongs to, as the inventory stage groups it (source `medsl`). */
export function localGroup(row: MedslLocalRow): PlaceableGroup {
  const trustee =
    row.statePo === 'IN' &&
    row.office.includes('TOWNSHIP TRUSTEE') &&
    row.stage === 'GEN' &&
    row.year === 2022 &&
    row.jurisdictionFips === row.countyFips &&
    row.countyName === row.jurisdictionName;
  return {
    ...(trustee
      ? {
          electionDate: row.date,
          kind: 'general' as const,
          special: row.special,
          magnitude: row.magnitude,
        }
      : {}),
    source: 'medsl',
    officeText: row.office,
    districtText: collapse(row.district),
    jurisdictionText: row.jurisdictionName,
    countyFips: row.countyFips,
  };
}

/** The office a LOCAL row counts towards, or why none (D-942 O-B). */
export function localOfficeOf(row: MedslLocalRow, ctx: LocalMapContext): LocalOffice {
  const resolved = resolveInventoryContest(localGroup(row), ctx);
  if ('officeSlug' in resolved) {
    return { slug: resolved.officeSlug };
  }
  return { unmapped: resolved.reason === 'no_office' ? 'no_office' : 'local_unplaced' };
}

/**
 * localOfficeOf with each contest's place resolved once: a state's LOCAL rows repeat one contest
 * over every precinct and candidate.
 */
export function localOfficeLookup(ctx: LocalMapContext): (row: MedslLocalRow) => LocalOffice {
  const seen = new Map<string, LocalOffice>();
  return (row) => {
    const group = localGroup(row);
    const key = [
      group.officeText,
      group.districtText ?? '',
      group.jurisdictionText ?? '',
      group.countyFips ?? '',
      ...(group.electionDate
        ? [group.electionDate, group.kind, group.special, group.magnitude]
        : []),
    ].join('\u0000');
    let found = seen.get(key);
    if (found === undefined) {
      found = localOfficeOf(row, ctx);
      seen.set(key, found);
    }
    return found;
  };
}

/**
 * A failed placement of a trustee row must not turn the remaining precincts
 * into an apparent win. The title can omit its county, so a conflict for a
 * bare title conservatively holds every identical title in this file.
 * Some named, unopposed candidates also have zero returns in every precinct.
 */
export class IndianaTrusteeReturns {
  private readonly incomplete = new Set<string>();

  reject(row: MedslLocalRow): void {
    if (row.office.includes('TOWNSHIP TRUSTEE')) this.incomplete.add(row.office);
  }

  hold(office: string, tally: ContestTally): string | null {
    if (!office.includes('TOWNSHIP TRUSTEE')) return null;
    if (this.incomplete.has(office)) return 'incomplete_trustee';
    if (tally.candidates.size === 0 || ![...tally.candidates.values()].some((c) => c.votes > 0))
      return 'no_trustee_votes';
    return null;
  }
}

/** Optional office-level metadata carried into contest resolution beside titles. */
export type InventoryOfficeMetadata = {
  readonly placeholder?: boolean;
  readonly seat_count_known?: boolean;
  readonly chosen_by?: string | null;
};

/** The inventory resolver's view of the state's offices: their references with titles and selection metadata. */
export function inventoryOffices(
  refs: readonly (Pick<
    OfficeRefRow,
    'slug' | 'identity' | 'jurisdiction_key' | 'office_type_id' | 'district_key'
  > &
    Partial<Pick<OfficeRefRow, 'seats' | 'seat_count_known'>>)[],
  titles: ReadonlyMap<string, string>,
  metadata?: ReadonlyMap<string, InventoryOfficeMetadata>,
): readonly InventoryOfficeRef[] {
  const seen = new Set<string>();
  const out: InventoryOfficeRef[] = [];
  for (const ref of refs) {
    if (seen.has(ref.slug)) continue;
    seen.add(ref.slug);
    const meta = metadata?.get(ref.slug);
    const seatCountKnown = meta?.seat_count_known ?? ref.seat_count_known;
    out.push({
      slug: ref.slug,
      identity: ref.identity,
      jurisdiction_key: ref.jurisdiction_key,
      office_type_id: ref.office_type_id,
      district_key: ref.district_key,
      title: titles.get(ref.slug) ?? null,
      ...(ref.seats !== undefined ? { seats: ref.seats } : {}),
      ...(meta?.placeholder !== undefined ? { placeholder: meta.placeholder } : {}),
      ...(seatCountKnown !== undefined ? { seat_count_known: seatCountKnown } : {}),
      ...(meta?.chosen_by !== undefined ? { chosen_by: meta.chosen_by } : {}),
    });
  }
  return out;
}
