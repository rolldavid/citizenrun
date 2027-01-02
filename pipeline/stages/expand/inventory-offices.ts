// PIPE-expand step 3a (D-942 O-B): offices from the contest inventory. A unit step 3 gives a
// placeholder gets one office per inventory row instead; a template `placeholder: true` office is
// replaced by the unit's rows of its type; any other unit gets an office for each row of a type
// none of its offices has. Every such office is real but thin: its title is sourced by its newest
// contest and every other fact is null, with no schedule, so no election is generated.
import { BOfficeSchema, kebab, officeSlugBase } from '@citizenrun/shared';
import type { BDistrict, BOffice } from '@citizenrun/shared';
import type { OfficeSlugRequest } from '../../lib/slug.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { isRegularInventoryContest, pickBoardSizeFromInventory } from '../contests/inventory.ts';
import type { InventoryRow } from '../contests/inventory.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  BY_DISTRICT_NO_LINE_NOTE,
  effectiveVerifiedBoardSize,
  hasSubDistrictGisLine,
  normalizeBoardArrangement,
} from './board-sizes.ts';
import type { StateVerifiedBoardSizes } from './board-sizes.ts';
import { resolveWardDistrictKey, targetWardUnitGeoid } from './offices.ts';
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
  readonly districtKey?: string;
  readonly seats?: number;
  readonly bodySize?: number | null;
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
  /** Stage 1's ward district keys (`ward:<unit GEOID>:<label>` or `ward:<unit GEOID>:<office type>:<label>`). */
  readonly wards: ReadonlySet<string>;
  /** Optional stage 1 exact state districts (`tiger:county:`, `tiger:cd:`) for resolving county/CD labels on statewide offices. */
  readonly stateDistricts?: readonly Pick<BDistrict, 'source_key' | 'name'>[];
  /** Verified per-unit board sizes and removals for the state (used to size mixed boards). */
  readonly verifiedBoardSizes?: StateVerifiedBoardSizes;
  /** Units where an official election result or explicit override names a mayor contest. */
  readonly electedMayorUnits?: ReadonlySet<string>;
  /** Optional `${unitGeoid}|${officeType}` or `${jurisdictionKey}|${officeType}` pairs elected by the whole unit. */
  readonly wholeUnitVoters?: ReadonlySet<string>;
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

const STATE_DISTRICT_RE = /^tiger:state:(\d{2})$/u;
const COUNTY_DISTRICT_RE = /^tiger:county:\d{5}$/u;
const CONGRESSIONAL_LABEL_RE = /^congressional-district-(\d+)(?:-(?:position|seat)-\d+)?$/u;
const SEAT_POSITION_SUFFIX_RE = /-(?:position|seat|department|place)-[a-z0-9]+$/u;
const COUNTY_SUFFIX_RE = /-count(?:y|ies)$/u;

export type ResolvedStateNamedArea =
  | { readonly kind: 'exact'; readonly districtKey: string }
  | { readonly kind: 'counties'; readonly countyKeys: readonly string[] };

/**
 * Resolves a statewide office's district label against existing congressional-district or county
 * outlines already loaded for the state:
 * - `congressional-district-3` -> `tiger:cd:<stateFips>03`
 * - `spokane-county-position-5` -> `['tiger:county:53063']`
 * - `benton-and-franklin-counties-position-1` -> `['tiger:county:53005', 'tiger:county:53021']`
 * - `ferry-pend-oreille-and-stevens-counties-position-2` -> all three counties, handling
 *   multi-word county names via greedy longest-match against the state's loaded county names.
 * Trailing `position-N` / `seat-N` tags identify seats rather than geographic areas and are
 * stripped only when preceded by an explicit county or congressional-district area name.
 */
export function resolveStateNamedArea(
  label: string,
  stateFips: string,
  stateDistricts: readonly Pick<BDistrict, 'source_key' | 'name'>[],
): ResolvedStateNamedArea | null {
  const labelKey = kebab(label);
  if (labelKey === '') return null;

  const cdMatch = CONGRESSIONAL_LABEL_RE.exec(labelKey);
  if (cdMatch?.[1] !== undefined) {
    const cdKey = `tiger:cd:${stateFips}${cdMatch[1].padStart(2, '0')}`;
    if (stateDistricts.some((d) => d.source_key === cdKey)) {
      return { kind: 'exact', districtKey: cdKey };
    }
    return null;
  }

  let areaKey = labelKey.replace(SEAT_POSITION_SUFFIX_RE, '');
  if (!COUNTY_SUFFIX_RE.test(areaKey)) return null;
  areaKey = areaKey.replace(COUNTY_SUFFIX_RE, '').trim();
  if (areaKey === '') return null;

  const countyEntries: { readonly slug: string; readonly key: string }[] = [];
  for (const district of stateDistricts) {
    if (!COUNTY_DISTRICT_RE.test(district.source_key)) continue;
    const stripped = district.name.replace(/\s+(?:county|parish|borough)$/iu, '').trim();
    const slug = kebab(stripped);
    if (slug !== '') {
      countyEntries.push({ slug, key: district.source_key });
    }
  }
  if (countyEntries.length === 0) return null;
  countyEntries.sort((a, b) => b.slug.length - a.slug.length || byteOrder(a.key, b.key));

  const matchedKeys: string[] = [];
  const seenKeys = new Set<string>();
  let rest = areaKey;
  while (rest !== '') {
    rest = rest.replace(/^(?:and-)+/u, '');
    if (rest === '') break;
    const hit = countyEntries.find(
      (entry) => rest === entry.slug || rest.startsWith(`${entry.slug}-`),
    );
    if (hit === undefined) return null;
    if (!seenKeys.has(hit.key)) {
      seenKeys.add(hit.key);
      matchedKeys.push(hit.key);
    }
    rest = rest.slice(hit.slug.length).replace(/^-+/u, '');
  }
  if (matchedKeys.length === 0) return null;
  matchedKeys.sort(byteOrder);
  return { kind: 'counties', countyKeys: matchedKeys };
}

/**
 * Sums regular ballot `vote_for` magnitudes per inventory row over the last 4 election years (else
 * the last 2 election years), taking one figure per election year so October and November contests
 * in the same year count as one election. Returns a per-row seat map only when every row has at
 * least one seat in the window and the total across all rows equals `targetSize`; else null.
 */
function seatCountsFromBallots(
  unitTypeRows: readonly InventoryRow[],
  targetSize: number,
): ReadonlyMap<string, number> | null {
  if (unitTypeRows.length === 0 || targetSize < 1) return null;
  const byRowYear = new Map<string, Map<number, number>>();
  let latestYear = -1;
  for (const row of unitTypeRows) {
    const perYear = new Map<number, number>();
    for (const contest of row.contests) {
      if (!isRegularInventoryContest(contest) || contest.magnitude == null) continue;
      const year = Number(contest.election_date.slice(0, 4));
      if (!Number.isInteger(year)) continue;
      const prev = perYear.get(year) ?? 0;
      perYear.set(year, Math.max(prev, contest.magnitude));
      if (year > latestYear) latestYear = year;
    }
    byRowYear.set(row.key, perYear);
  }
  if (latestYear < 0) return null;
  for (const windowYears of [4, 2] as const) {
    const minYear = latestYear - windowYears + 1;
    const perRow = new Map<string, number>();
    let total = 0;
    let complete = true;
    for (const row of unitTypeRows) {
      const perYear = byRowYear.get(row.key);
      let rowSeats = 0;
      if (perYear !== undefined) {
        for (const [year, mag] of perYear) {
          if (year >= minYear && year <= latestYear) {
            rowSeats += mag;
          }
        }
      }
      if (rowSeats < 1) {
        complete = false;
        break;
      }
      perRow.set(row.key, rowSeats);
      total += rowSeats;
    }
    if (complete && total === targetSize) {
      return perRow;
    }
  }
  return null;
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

/** Canonical role class for multi-officer municipal/township/county office types. */
export type OfficerTitleClass =
  | 'clerk'
  | 'treasurer'
  | 'collector'
  | 'auditor'
  | 'attorney'
  | 'marshal'
  | 'assessor'
  | 'combined';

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

const OFFICER_CLASS_PATTERNS: readonly (readonly [
  cls: Exclude<OfficerTitleClass, 'combined'> | 'recorder',
  pattern: RegExp,
])[] = [
  ['clerk', /\bclerk\b/u],
  ['treasurer', /\btreasurer\b/u],
  ['collector', /\b(?:tax collector|collector(?: of taxes)?|receiver(?: of taxes)?)\b/u],
  ['auditor', /\b(?:auditor|controller|comptroller)\b/u],
  ['attorney', /\b(?:attorney|solicitor|law director|director of law)\b/u],
  ['marshal', /\bmarshal\b/u],
  ['assessor', /\bassessor\b/u],
  ['recorder', /\brecorder\b/u],
];

/**
 * Classifies an officer title into a canonical role class (`clerk`, `treasurer`, `collector`,
 * `auditor`, `attorney`, `marshal`, `assessor`, or `combined`) so two distinct offices sharing one
 * office type (for example Clerk and Treasurer) never suppress each other while synonymous rule and
 * template titles (for example `Tax Collector` and `Collector of Taxes`, or `Clerk` and `Town
 * Clerk`) resolve to the same class without creating duplicates.
 */
export function officerTitleClass(title: string, unitName = ''): OfficerTitleClass | null {
  const norm = roleWordsOf(title, unitName);
  if (norm === '') return null;
  const matched: (Exclude<OfficerTitleClass, 'combined'> | 'recorder')[] = [];
  for (const [cls, pattern] of OFFICER_CLASS_PATTERNS) {
    if (pattern.test(norm)) {
      matched.push(cls);
    }
  }
  if (matched.length >= 2) return 'combined';
  const [only] = matched;
  if (only === undefined || only === 'recorder') return null;
  return only;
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
  // For mixed office types (e.g. city-officer holding Clerk and Treasurer, or county-row-other
  // holding Coroner and Constable), compare canonical title classes rather than raw title strings.
  const rowClass = officerTitleClass(row.title, unitName);
  const rowRole = roleWordsOf(row.title, unitName);
  if (rowRole === '') return true;
  return sameType.some((office) => {
    if (office.title === undefined) return true;
    const officeClass = officerTitleClass(office.title, unitName);
    if (rowClass !== null || officeClass !== null) {
      return rowClass === officeClass;
    }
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
      // (1) A unit step 3 gives a placeholder: every row not already served by a modeled
      // non-placeholder office, and replace each placeholder unless it is a `city-council`
      // placeholder with no `city-council` inventory row (a mayor contest alone never drops
      // the council).
      const nonPlaceholder = existing.filter((o) => !o.placeholder);
      const unservedRows =
        nonPlaceholder.length === 0
          ? rows
          : rows.filter((row) => !isRowServed(row, unit.name, nonPlaceholder));
      const hasCouncilRow = unservedRows.some((row) => row.office_type_id === 'city-council');
      const replaceable = stepThree.filter(
        (o) => o.officeTypeId !== 'city-council' || hasCouncilRow,
      );
      const inherited =
        replaceable.length === 1 && replaceable[0]?.partisan != null ? replaceable[0] : null;
      for (const row of unservedRows) {
        chosen.push({
          row,
          unit,
          replacedEntry:
            inherited !== null && row.office_type_id === inherited.officeTypeId ? inherited : null,
        });
      }
      replaced.push(...replaceable.map((o) => o.slug));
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
      const wardUnit = targetWardUnitGeoid({
        jurisdictionKind: unit.kind,
        countyGeoid: unit.countyGeoid,
        placeGeoid: unit.placeGeoid,
        ownDistrictKey: unit.ownDistrictKey,
      });
      const ward = resolveWardDistrictKey(input.wards, wardUnit, row.office_type_id, labelKey);
      const stateMatch = STATE_DISTRICT_RE.exec(unit.ownDistrictKey);
      const namedArea =
        ward === null && stateMatch?.[1] !== undefined && input.stateDistricts !== undefined
          ? resolveStateNamedArea(row.label, stateMatch[1], input.stateDistricts)
          : null;
      if (ward !== null) {
        districtKey = ward;
      } else if (namedArea?.kind === 'exact') {
        districtKey = namedArea.districtKey;
      } else if (namedArea?.kind === 'counties') {
        districtKey = `parent_fallback:${unit.key}:${labelKey}`;
        const singleCounty = namedArea.countyKeys.length === 1 ? namedArea.countyKeys[0] : null;
        fallback = {
          key: districtKey,
          jurisdictionKey: unit.key,
          name: `${unit.name} ${titleCaseLabel(row.label)}`,
          ownDistrictKey: singleCounty ?? unit.ownDistrictKey,
          viaKeys: namedArea.countyKeys,
          ...(singleCounty !== null ? { wholeUnitVoters: true } : {}),
        };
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
  const unitsWithMayor = new Set<string>();
  for (const { row } of chosen) {
    const key = `${row.jurisdiction_key}|${row.office_type_id}`;
    const list = rowsByUnitType.get(key) ?? [];
    list.push(row);
    rowsByUnitType.set(key, list);
    if (row.office_type_id === 'mayor') {
      unitsWithMayor.add(row.jurisdiction_key);
    }
  }
  for (const [unitKey, existingOffices] of input.unitOffices) {
    for (const office of existingOffices) {
      if (office.officeTypeId !== 'mayor' || replacedSet.has(office.slug)) continue;
      const unsized = office.placeholder || office.seatCountKnown === false;
      const removal = input.verifiedBoardSizes?.removals.get(`${unitKey}|mayor`);
      const refusedBoardChosen =
        removal !== undefined &&
        removal.reason === 'chosen_by_the_board' &&
        (input.electedMayorUnits?.has(unitKey) ?? false);
      if (unsized && removal !== undefined && !refusedBoardChosen) continue;
      unitsWithMayor.add(unitKey);
    }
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
    const unitTypeKey = `${row.jurisdiction_key}|${row.office_type_id}`;
    const unitTypeRows = rowsByUnitType.get(unitTypeKey) ?? [row];
    const numberedCount = unitTypeRows.filter((sibling) => sibling.label !== null).length;
    const hasLabelledSibling = numberedCount > 0;
    const legalPick =
      replacedEntry?.legalSizes !== undefined
        ? pickBoardSizeFromInventory(unitTypeRows, replacedEntry.legalSizes, {
            cycleElections: inheritedTermYears === 3 ? 3 : 2,
          })
        : null;
    const verifiedEntry = input.verifiedBoardSizes?.sizes.get(unitTypeKey);
    const verifiedSize =
      verifiedEntry !== undefined
        ? effectiveVerifiedBoardSize(verifiedEntry, unitsWithMayor.has(row.jurisdiction_key))
        : null;
    let resolvedSeats = 1;
    let resolvedBodySize: number | null = null;
    let seatsUnknown = false;
    let sizeProof: {
      readonly source_url: string;
      readonly quote: string | null;
      readonly confidence: 'low' | 'medium';
      readonly checked_at: string;
    } | null = null;
    if (hasLabelledSibling) {
      let targetSize: number | null = null;
      if (verifiedEntry !== undefined && verifiedSize !== null) {
        targetSize = verifiedSize;
        sizeProof = {
          source_url: verifiedEntry.sourceUrl,
          quote: verifiedEntry.quote,
          confidence: verifiedEntry.quote === null ? 'low' : 'medium',
          checked_at: input.checkedAt,
        };
      } else if (legalPick !== null) {
        targetSize = legalPick.size;
        sizeProof = {
          source_url: legalPick.sourceUrl,
          quote: null,
          confidence: 'low',
          checked_at: input.checkedAt,
        };
      }
      if (targetSize !== null) {
        resolvedBodySize = targetSize;
        const ballotSeats = seatCountsFromBallots(unitTypeRows, targetSize);
        const rowSeats = ballotSeats?.get(row.key);
        if (rowSeats !== undefined) {
          resolvedSeats = rowSeats;
        } else {
          resolvedSeats = 1;
          seatsUnknown = true;
        }
      }
    } else if (legalPick !== null) {
      resolvedSeats = row.label === null ? legalPick.size : 1;
      resolvedBodySize = legalPick.size;
      sizeProof = {
        source_url: legalPick.sourceUrl,
        quote: null,
        confidence: 'low',
        checked_at: input.checkedAt,
      };
    }
    const unsizedWholeBoard =
      seatsUnknown ||
      (row.label === null &&
        !hasLabelledSibling &&
        legalPick === null &&
        WHOLE_BOARD_OFFICE_TYPES.has(row.office_type_id));
    const inheritedMeta: BOffice['field_meta'] = {};
    if (replacedEntry?.fieldMeta !== undefined) {
      for (const field of ['term_years', 'term_limit_terms', 'partisan', 'eligibility'] as const) {
        const entryMeta = replacedEntry.fieldMeta[field];
        if (entryMeta !== undefined) inheritedMeta[field] = entryMeta;
      }
    }
    if (sizeProof !== null) {
      inheritedMeta['body_size'] = sizeProof;
      if (!seatsUnknown && (hasLabelledSibling || row.label === null)) {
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
    const bridgedArrangement = normalizeBoardArrangement(verifiedEntry?.arrangement, {
      state: input.state,
      officeTypeId: row.office_type_id,
      unitKey: unit.key,
      wholeUnitVoters: input.wholeUnitVoters,
    });
    const needsBoundarySearch =
      (bridgedArrangement === 'by_district' || bridgedArrangement === 'mixed') &&
      !hasSubDistrictGisLine(districtKey);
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
        ...(bridgedArrangement !== null ? { seat_arrangement: bridgedArrangement } : {}),
        ...(needsBoundarySearch
          ? { needs_boundary_search: true, district_line_note: BY_DISTRICT_NO_LINE_NOTE }
          : {}),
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
