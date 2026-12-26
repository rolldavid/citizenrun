// PIPE-expand step 3a (D-942 O-B): offices from the contest inventory. A unit step 3 gives a
// placeholder gets one office per inventory row instead; a template `placeholder: true` office is
// replaced by the unit's rows of its type; any other unit gets an office for each row of a type
// none of its offices has. Every such office is real but thin: its title is sourced by its newest
// contest and every other fact is null, with no schedule, so no election is generated.
import { BOfficeSchema, kebab, officeSlugBase } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import type { OfficeSlugRequest } from '../../lib/slug.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { pickBoardSizeFromInventory } from '../contests/inventory.ts';
import type { InventoryRow } from '../contests/inventory.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { FallbackPlan } from './offices.ts';
import type { ExpandUnit } from './units.ts';

/** One office stage 4 gave a unit before step 3a. */
export type InventoryUnitOffice = {
  readonly officeTypeId: string;
  /** The office's `placeholder` flag (a step 3 placeholder or a `placeholder: true` entry's office). */
  readonly placeholder: boolean;
  /** True for the office of a template `placeholder: true` entry (step 2). */
  readonly fromPlaceholderEntry: boolean;
  readonly slug: string;
  readonly title?: string;
  readonly identity?: string;
  /** Template properties inherited when a template `placeholder: true` office is replaced. */
  readonly templateKey?: string | null;
  readonly termYears?: number | null;
  readonly termLimitTerms?: number | null;
  readonly termStart?: TermStartRule | null;
  readonly partisan?: boolean | null;
  readonly schedule?: string | null;
  readonly trackSet?: string | null;
  readonly legalSizes?: readonly number[];
  readonly seatCountKnown?: boolean;
  readonly eligibility?: BOffice['eligibility'];
  readonly fieldMeta?: BOffice['field_meta'];
};

export type InventoryOfficePlan = {
  readonly offices: readonly BOffice[];
  readonly refs: readonly OfficeRefRow[];
  /** The `parent_fallback` districts a by-district seat stands on, made by step 2's helper. */
  readonly fallbackPlans: readonly FallbackPlan[];
  /** The slugs of the placeholder offices the inventory offices replace. */
  readonly replacedPlaceholders: readonly string[];
  /** Identities the slug assigner gave no slug (PIPE-slugs `slug_unique`). */
  readonly unassigned: readonly string[];
  /** Inventory rows whose unit stage 4 has no district for, and so no office of. */
  readonly unitMissing: number;
};

export type InventoryOfficesInput = {
  readonly state: string;
  readonly rows: readonly InventoryRow[];
  readonly units: ReadonlyMap<string, ExpandUnit>;
  readonly unitOffices: ReadonlyMap<string, readonly InventoryUnitOffice[]>;
  /** The inventory run's finish instant: the title proof's `checked_at`. */
  readonly checkedAt: string;
  /** Stage 1's ward district keys (`ward:<place GEOID>:<label>`). */
  readonly wards: ReadonlySet<string>;
  readonly assignSlugs: (
    requests: readonly OfficeSlugRequest[],
    options?: { readonly retiredIdentities?: ReadonlySet<string> },
  ) => ReadonlyMap<string, string>;
};

/** The PIPE-slugs identity of an inventory office. */
export function inventoryIdentity(key: string): string {
  return `contest:${key}`;
}

/** A seat label in title case, as the inventory row's title writes it. */
function titleCaseLabel(label: string): string {
  return label
    .split(' ')
    .map((word) =>
      /\d/.test(word) ? word : `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`,
    )
    .join(' ');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Multi-member board office types whose whole-body ballot rows do not establish a 1-seat size. */
const WHOLE_BOARD_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'county-commission',
  'township-board',
  'school-board',
  'community-college-board',
  'water-district-board',
  'fire-district-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'soil-water-conservation-board',
  'special-district-other',
  'board-of-review',
  'pension-board',
  'coop-board',
]);

/** Mixed office types where several distinct elected offices share one type id on the same unit. */
const MIXED_ROLE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'county-row-other',
  'city-officer',
  'township-officer',
  'statewide-executive-other',
  'special-district-other',
]);

/** Role words of a title (removing jurisdiction prefix and trailing `, Seat` label) for mixed-type checks. */
function roleWordsOf(title: string, unitName: string): string {
  const withoutSeat = title.split(',')[0] ?? title;
  const fold = (s: string) => kebab(s).replaceAll('-', ' ').trim();
  let norm = fold(withoutSeat);
  const unit = fold(unitName);
  if (unit !== '' && norm.startsWith(`${unit} `)) {
    norm = norm.slice(unit.length + 1).trim();
  }
  return norm;
}

/** Whether any existing office on the unit already serves this inventory row. */
function isRowServed(
  row: InventoryRow,
  unitName: string,
  existing: readonly InventoryUnitOffice[],
): boolean {
  const sameType = existing.filter((o) => o.officeTypeId === row.office_type_id);
  if (sameType.length === 0) return false;
  if (!MIXED_ROLE_OFFICE_TYPES.has(row.office_type_id)) return true;
  // For mixed office types (e.g. county-row-other holding Coroner and Constable on one parish),
  // compare titles so a Coroner office never suppresses Constable offices of the same type.
  const rowRole = roleWordsOf(row.title, unitName);
  if (rowRole === '') return true;
  return sameType.some((office) => {
    if (office.title === undefined) return true;
    const officeRole = roleWordsOf(office.title, unitName);
    return (
      officeRole === rowRole ||
      officeRole.endsWith(` ${rowRole}`) ||
      rowRole.endsWith(` ${officeRole}`)
    );
  });
}

/** The rows of each unit that step 3a turns into offices, and the placeholders they replace. */
function chooseRows(input: InventoryOfficesInput): {
  readonly chosen: readonly {
    readonly row: InventoryRow;
    readonly unit: ExpandUnit;
    readonly replacedEntry: InventoryUnitOffice | null;
  }[];
  readonly replaced: readonly string[];
  readonly unitMissing: number;
} {
  const byUnit = new Map<string, InventoryRow[]>();
  for (const row of input.rows) {
    // A body seen only in special elections makes no office.
    if (row.special_only) continue;
    const list = byUnit.get(row.jurisdiction_key) ?? [];
    list.push(row);
    byUnit.set(row.jurisdiction_key, list);
  }
  const chosen: {
    row: InventoryRow;
    unit: ExpandUnit;
    replacedEntry: InventoryUnitOffice | null;
  }[] = [];
  const replaced: string[] = [];
  let unitMissing = 0;
  for (const unitKey of [...byUnit.keys()].sort(byteOrder)) {
    const rows = [...(byUnit.get(unitKey) ?? [])].sort((a, b) => byteOrder(a.key, b.key));
    const unit = input.units.get(unitKey);
    if (unit === undefined) {
      unitMissing += rows.length;
      continue;
    }
    const existing = input.unitOffices.get(unitKey) ?? [];
    const stepThree = existing.filter((o) => o.placeholder && !o.fromPlaceholderEntry);
    if (stepThree.length > 0) {
      // (1) A unit step 3 gives a placeholder: every row, and no placeholder.
      const inherited =
        stepThree.length === 1 && stepThree[0]?.partisan != null ? stepThree[0] : null;
      for (const row of rows) chosen.push({ row, unit, replacedEntry: inherited });
      replaced.push(...stepThree.map((o) => o.slug));
      continue;
    }
    // (2) A `placeholder: true` or `seat_count_known: false` template office of type T is kept when
    // the only ballot row of type T names the whole body (`label === null`), preserving its slug,
    // powers, schedule, and verified board size. When ballot rows name numbered/ward/district
    // sub-seats, they replace the template office.
    // (3) A row of a type none of the unit's offices has is added beside them.
    const entryByType = new Map<string, InventoryUnitOffice>();
    for (const o of existing) {
      if (
        (o.fromPlaceholderEntry || o.seatCountKnown === false) &&
        !entryByType.has(o.officeTypeId)
      ) {
        entryByType.set(o.officeTypeId, o);
      }
    }
    const rowsByType = new Map<string, InventoryRow[]>();
    for (const row of rows) {
      const list = rowsByType.get(row.office_type_id) ?? [];
      list.push(row);
      rowsByType.set(row.office_type_id, list);
    }
    const replacedTypes = new Set<string>();
    for (const row of rows) {
      const entry = entryByType.get(row.office_type_id);
      if (entry !== undefined) {
        const typeRows = rowsByType.get(row.office_type_id) ?? [row];
        if (typeRows.length === 1 && typeRows[0]?.label === null) {
          continue;
        }
        chosen.push({ row, unit, replacedEntry: entry });
        replacedTypes.add(row.office_type_id);
      } else if (!isRowServed(row, unit.name, existing)) {
        chosen.push({ row, unit, replacedEntry: null });
      }
    }
    replaced.push(
      ...existing
        .filter(
          (o) =>
            (o.fromPlaceholderEntry || o.seatCountKnown === false) &&
            replacedTypes.has(o.officeTypeId),
        )
        .map((o) => o.slug),
    );
  }
  return { chosen, replaced, unitMissing };
}

/** PIPE-expand step 3a over a state's inventory rows. Pure. */
export function inventoryOffices(input: InventoryOfficesInput): InventoryOfficePlan {
  const { chosen, replaced, unitMissing } = chooseRows(input);
  const replacedSet = new Set(replaced);
  const retiredIdentities = new Set<string>();
  for (const list of input.unitOffices.values()) {
    for (const office of list) {
      if (replacedSet.has(office.slug) && office.identity !== undefined) {
        retiredIdentities.add(office.identity);
      }
    }
  }
  const placed = chosen.map((item) => {
    const { row, unit } = item;
    let districtKey = unit.ownDistrictKey;
    let fallback: FallbackPlan | null = null;
    if (row.label !== null) {
      const labelKey = kebab(row.label);
      const ward = unit.placeGeoid === null ? null : `ward:${unit.placeGeoid}:${labelKey}`;
      if (ward !== null && input.wards.has(ward)) {
        districtKey = ward;
      } else {
        districtKey = `parent_fallback:${unit.key}:${labelKey}`;
        fallback = {
          key: districtKey,
          jurisdictionKey: unit.key,
          name: `${unit.name} ${titleCaseLabel(row.label)}`,
          ownDistrictKey: unit.ownDistrictKey,
          viaKeys: unit.exactViaKeys,
        };
      }
    }
    return { ...item, districtKey, fallback };
  });
  const assigned = input.assignSlugs(
    placed.map(({ row, unit, districtKey }) => ({
      identity: inventoryIdentity(row.key),
      base: officeSlugBase(input.state, unit.name, row.title),
      officeTypeId: row.office_type_id,
      jurisdictionKey: unit.key,
      jurisdictionKind: unit.kind,
      districtKey,
    })),
    { retiredIdentities },
  );
  const rowsByUnitType = new Map<string, InventoryRow[]>();
  for (const { row } of chosen) {
    const key = `${row.jurisdiction_key}|${row.office_type_id}`;
    const list = rowsByUnitType.get(key) ?? [];
    list.push(row);
    rowsByUnitType.set(key, list);
  }
  const offices: BOffice[] = [];
  const refs: OfficeRefRow[] = [];
  const fallbackPlans: FallbackPlan[] = [];
  const planned = new Set<string>();
  const unassigned: string[] = [];
  for (const { row, unit, replacedEntry, districtKey, fallback } of placed) {
    const identity = inventoryIdentity(row.key);
    const slug = assigned.get(identity);
    if (slug === undefined) {
      unassigned.push(identity);
      continue;
    }
    if (fallback !== null && !planned.has(fallback.key)) {
      planned.add(fallback.key);
      fallbackPlans.push(fallback);
    }
    // The contests are newest first: the first is the title's proof.
    const newest = row.contests[0];
    const inheritedTermYears = replacedEntry?.termYears ?? null;
    const inheritedTermLimitTerms = replacedEntry?.termLimitTerms ?? null;
    const inheritedPartisan = replacedEntry?.partisan ?? null;
    const inheritedSchedule = replacedEntry?.schedule ?? null;
    const inheritedTrackSet = replacedEntry?.trackSet ?? null;
    const inheritedTemplateKey = replacedEntry?.templateKey ?? null;
    const inheritedTermStart = replacedEntry?.termStart ?? null;
    const inheritedEligibility = replacedEntry?.eligibility ?? null;
    const unitTypeRows = rowsByUnitType.get(`${row.jurisdiction_key}|${row.office_type_id}`) ?? [
      row,
    ];
    const hasLabelledSibling = unitTypeRows.some((sibling) => sibling.label !== null);
    const legalPick =
      replacedEntry?.legalSizes !== undefined
        ? pickBoardSizeFromInventory(unitTypeRows, replacedEntry.legalSizes, {
            cycleElections: inheritedTermYears === 3 ? 3 : 2,
          })
        : null;
    const resolvedSeats = row.label === null && legalPick !== null ? legalPick.size : 1;
    const resolvedBodySize = legalPick !== null ? legalPick.size : null;
    const unsizedWholeBoard =
      row.label === null &&
      !hasLabelledSibling &&
      legalPick === null &&
      WHOLE_BOARD_OFFICE_TYPES.has(row.office_type_id);
    const inheritedMeta: BOffice['field_meta'] = {};
    if (replacedEntry?.fieldMeta !== undefined) {
      for (const field of ['term_years', 'term_limit_terms', 'partisan', 'eligibility'] as const) {
        const entryMeta = replacedEntry.fieldMeta[field];
        if (entryMeta !== undefined) inheritedMeta[field] = entryMeta;
      }
    }
    if (legalPick !== null) {
      const sizeProof = {
        source_url: legalPick.sourceUrl,
        quote: null,
        confidence: 'low' as const,
        checked_at: input.checkedAt,
      };
      inheritedMeta['body_size'] = sizeProof;
      if (row.label === null) {
        inheritedMeta['seats'] = sizeProof;
      }
    }
    offices.push(
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: unit.key,
        district_key: districtKey,
        office_type_id: row.office_type_id,
        title: row.title,
        placeholder: false,
        ...(unsizedWholeBoard ? { seats_known: false, seat_count_known: false } : {}),
        seats: resolvedSeats,
        body_size: resolvedBodySize,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: inheritedTermYears,
        term_limit_terms: inheritedTermLimitTerms,
        partisan: inheritedPartisan,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: inheritedEligibility,
        field_meta: {
          ...inheritedMeta,
          title: {
            source_url: newest?.source_url ?? null,
            quote: null,
            confidence: 'low',
            checked_at: input.checkedAt,
          },
        },
      }),
    );
    refs.push(
      OfficeRefRowSchema.parse({
        slug,
        identity,
        origin: 's04-expand',
        template_key: inheritedTemplateKey,
        office_type_id: row.office_type_id,
        jurisdiction_key: unit.key,
        jurisdiction_kind: unit.kind,
        district_key: districtKey,
        county_geoid: unit.countyGeoid,
        party: null,
        party_selection: null,
        partisan: inheritedPartisan,
        schedule: inheritedSchedule,
        track_set: inheritedTrackSet,
        stagger: [],
        stagger_group: null,
        seats: resolvedSeats,
        body_size: resolvedBodySize,
        term_years: inheritedTermYears,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: unit.population,
        ...(unsizedWholeBoard ? { seat_count_known: false } : {}),
        ...(inheritedTermStart === null ? {} : { term_start: inheritedTermStart }),
      }),
    );
  }
  return {
    offices,
    refs,
    fallbackPlans,
    replacedPlaceholders: [...new Set(replaced)].sort(byteOrder),
    unassigned,
    unitMissing,
  };
}
