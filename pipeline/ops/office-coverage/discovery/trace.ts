// The full match trace of one unit: every classifier considered beside the first match, the office
// selectors of the chosen owner with the reason each was passed over, the offices and seats each
// applying selector gives, and two selectors that give the same seats. It mirrors the expansion's
// decisions (unitOffices) and never changes them.
import {
  TemplatePatternError,
  patternMatches,
  traceUnitMatch,
} from '../../../stages/expand/match.ts';
import type { UnitMatchTrace } from '../../../stages/expand/match.ts';
import { appliesTo } from '../../../stages/expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../../../stages/expand/units.ts';
import type { OfficeEntry, StateTemplate } from '../../../templates/schema.ts';
import { fillLabel } from '../../../templates/title.ts';

export type SelectorExclusion =
  'name_pattern' | 'population_unknown' | 'population_min' | 'population_max' | 'pattern_error';

export type SeatBasis = 'at_large' | 'by_district';

export type SelectorTrace = {
  readonly path: string;
  readonly key: string;
  readonly officeType: string;
  /** The entry's title pattern; entries of one office type with different titles add seats. */
  readonly title: string;
  readonly arrangement: OfficeEntry['seats']['arrangement'];
  readonly applies: boolean;
  readonly excludedBy: SelectorExclusion | null;
  readonly placeholder: boolean;
  /** A placeholder entry that applies: the key of another applying entry of its office type. */
  readonly servedBy: string | null;
  /** Offices this entry gives the unit; 0 when it does not apply or is served. */
  readonly offices: number;
  /** Seats of those offices, as the expansion counts them. */
  readonly seats: number;
  /** False when a count the seats rest on is not written in the template (the expansion's 1). */
  readonly seatsStated: boolean;
  readonly bases: readonly SeatBasis[];
  /** The district labels a by-district entry gives; empty otherwise. */
  readonly labels: readonly string[];
};

export type UnitOutcome =
  'offices' | 'placeholder' | 'not_elected' | 'inactive' | 'statewide_seats' | 'pattern_error';

export type OwnerTrace = {
  readonly kind: 'government_type' | 'special_district';
  readonly index: number;
  readonly key: string;
  readonly path: string;
  readonly elected: boolean;
  /** The citation of the owner's `elected` value: the provision that places or excludes the unit. */
  readonly provision: string;
  readonly statewideSeats: readonly string[] | null;
};

/**
 * Two or more applying entries giving the same seats: the same office type and title at large,
 * or the same office type and a district label in common by district.
 */
export type SelectorCollision = {
  readonly officeType: string;
  readonly basis: SeatBasis;
  readonly entries: readonly string[];
};

export type OfficeTypeSeats = {
  readonly officeType: string;
  readonly offices: number;
  readonly seats: number;
  readonly seatsStated: boolean;
  readonly bases: readonly SeatBasis[];
  readonly entries: readonly string[];
};

export type UnitTrace = {
  readonly state: string;
  readonly unitKey: string;
  readonly kind: ExpandUnitKind;
  readonly name: string;
  readonly population: number | null;
  readonly match: UnitMatchTrace;
  readonly owner: OwnerTrace | null;
  readonly outcome: UnitOutcome;
  /** The pattern path that stops the expansion of this unit, for `pattern_error`. */
  readonly errorPath: string | null;
  readonly selectors: readonly SelectorTrace[];
  /** Offices the expansion gives the unit, placeholders included. */
  readonly offices: number;
  /** Seats by office type, sorted by office type; a placeholder counts as one seat of its type. */
  readonly byOfficeType: readonly OfficeTypeSeats[];
  readonly collisions: readonly SelectorCollision[];
};

const PLACEHOLDER_TYPE: Readonly<Record<ExpandUnitKind, string>> = {
  county: 'county-commission',
  city: 'city-council',
  township: 'township-board',
  school_district: 'school-board',
  special_district: 'special-district-other',
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Why `applies_to` passes over a unit, in the order the expansion tests it; null when it applies. */
function selectorExclusion(
  entry: OfficeEntry,
  path: string,
  name: string,
  population: number | null,
): SelectorExclusion | null {
  let applies: boolean;
  try {
    applies = appliesTo(entry, path, name, population);
  } catch (error) {
    if (error instanceof TemplatePatternError) {
      return 'pattern_error';
    }
    throw error;
  }
  if (applies) {
    return null;
  }
  const narrow = entry.applies_to;
  if (narrow === null) {
    throw new Error(`the selector at ${path} has no applies_to but did not apply`);
  }
  if (
    narrow.name_pattern !== null &&
    !patternMatches(narrow.name_pattern, name, `${path}.applies_to.name_pattern`)
  ) {
    return 'name_pattern';
  }
  if (population === null) {
    return 'population_unknown';
  }
  if (narrow.population_min !== null && population < narrow.population_min) {
    return 'population_min';
  }
  return 'population_max';
}

/** The district labels a by-district or mixed entry gives, as entryOffices fills them. */
export function districtLabels(entry: OfficeEntry): readonly string[] {
  const districtCount = entry.seats.district_count;
  const explicit = entry.seats.district_labels;
  if (entry.seats.arrangement === 'at_large' || districtCount === null) {
    return [];
  }
  if (explicit !== undefined) {
    return explicit.map((item) => (typeof item === 'string' ? item : item.label));
  }
  const pattern = entry.seats.label_pattern;
  if (pattern === null) {
    return [];
  }
  return Array.from({ length: districtCount.value }, (_, i) => fillLabel(pattern, i + 1));
}

/** The offices, seats and seat bases an applying, unserved entry gives, as entryOffices makes them. */
function entryYield(entry: OfficeEntry): {
  readonly offices: number;
  readonly seats: number;
  readonly seatsStated: boolean;
  readonly bases: readonly SeatBasis[];
} {
  let offices = 0;
  let seats = 0;
  let seatsStated = true;
  const bases: SeatBasis[] = [];
  const arrangement = entry.seats.arrangement;
  if (arrangement === 'at_large' || arrangement === 'mixed') {
    offices += 1;
    seats += entry.seats.count?.value ?? 1;
    seatsStated &&= entry.seats.count !== null;
    bases.push('at_large');
  }
  const districtCount = entry.seats.district_count;
  const explicit = entry.seats.district_labels;
  if (
    (arrangement === 'by_district' || arrangement === 'mixed') &&
    districtCount !== null &&
    (entry.seats.label_pattern !== null || explicit !== undefined)
  ) {
    offices += districtCount.value;
    seats +=
      explicit !== undefined
        ? explicit.reduce(
            (sum, item) =>
              sum + (typeof item === 'string' ? (entry.seats.per_district ?? 1) : item.seats),
            0,
          )
        : districtCount.value * (entry.seats.per_district ?? 1);
    bases.push('by_district');
  }
  return { offices, seats, seatsStated, bases };
}

function ownerOf(
  template: StateTemplate,
  match: UnitMatchTrace['chosen'],
): (OwnerTrace & { readonly entries: readonly OfficeEntry[]; readonly prefix: string }) | null {
  if (match === null || match.kind === 'none') {
    return null;
  }
  if (match.kind === 'government_type') {
    const type = template.government_types[match.index];
    if (type === undefined) {
      return null;
    }
    const path = `government_types.${String(match.index)}`;
    return {
      kind: 'government_type',
      index: match.index,
      key: type.key,
      path,
      elected: type.elected.value,
      provision: type.elected.citation,
      statewideSeats: null,
      entries: type.offices,
      prefix: `${path}.offices`,
    };
  }
  const block = template.special_districts[match.index];
  if (block === undefined) {
    return null;
  }
  const path = `special_districts.${String(match.index)}`;
  return {
    kind: 'special_district',
    index: match.index,
    key: block.key,
    path,
    elected: block.elected.value,
    provision: block.elected.citation,
    statewideSeats: block.statewide_seats ?? null,
    entries: block.offices,
    prefix: `${path}.offices`,
  };
}

function placeholderOnly(unit: ExpandUnit): readonly OfficeTypeSeats[] {
  return [
    {
      officeType: PLACEHOLDER_TYPE[unit.kind],
      offices: 1,
      seats: 1,
      seatsStated: false,
      bases: ['at_large'],
      entries: [],
    },
  ];
}

/**
 * The trace of one unit of `state` under its template: the outcome is the expansion's own
 * (inactive, not elected, statewide seats, the applicable entries' offices, else one placeholder).
 */
export function traceUnit(state: string, unit: ExpandUnit, template: StateTemplate): UnitTrace {
  const match = traceUnitMatch(unit, template);
  const base = {
    state,
    unitKey: unit.key,
    kind: unit.kind,
    name: unit.name,
    population: unit.population,
    match,
  };
  const empty = { selectors: [], offices: 0, byOfficeType: [], collisions: [] };
  const found = ownerOf(template, match.chosen);
  const owner: OwnerTrace | null =
    found === null
      ? null
      : {
          kind: found.kind,
          index: found.index,
          key: found.key,
          path: found.path,
          elected: found.elected,
          provision: found.provision,
          statewideSeats: found.statewideSeats,
        };
  if (unit.censusActive === false) {
    return { ...base, owner, outcome: 'inactive', errorPath: null, ...empty };
  }
  if (match.chosen === null) {
    return { ...base, owner, outcome: 'pattern_error', errorPath: match.errorPath, ...empty };
  }
  if (found === null) {
    return {
      ...base,
      owner,
      outcome: 'placeholder',
      errorPath: null,
      selectors: [],
      offices: 1,
      byOfficeType: placeholderOnly(unit),
      collisions: [],
    };
  }
  if (found.kind === 'special_district' && found.elected && found.statewideSeats !== null) {
    return { ...base, owner, outcome: 'statewide_seats', errorPath: null, ...empty };
  }
  if (!found.elected) {
    return { ...base, owner, outcome: 'not_elected', errorPath: null, ...empty };
  }
  const judged = found.entries.map((entry, j) => {
    const path = `${found.prefix}.${String(j)}`;
    return {
      entry,
      path,
      excludedBy: selectorExclusion(entry, path, unit.name, unit.population),
    };
  });
  const broken = judged.find((item) => item.excludedBy === 'pattern_error');
  const applying = judged.filter((item) => item.excludedBy === null);
  const selectors: SelectorTrace[] = judged.map(({ entry, path, excludedBy }) => {
    const placeholder = entry.placeholder === true;
    const common = {
      path,
      key: entry.key,
      officeType: entry.office_type,
      title: entry.title,
      arrangement: entry.seats.arrangement,
      applies: excludedBy === null,
      excludedBy,
      placeholder,
    };
    if (excludedBy !== null) {
      return {
        ...common,
        servedBy: null,
        offices: 0,
        seats: 0,
        seatsStated: true,
        bases: [],
        labels: [],
      };
    }
    if (placeholder) {
      const server = applying.find(
        (other) => other.entry !== entry && other.entry.office_type === entry.office_type,
      );
      if (server !== undefined) {
        return {
          ...common,
          servedBy: server.entry.key,
          offices: 0,
          seats: 0,
          seatsStated: true,
          bases: [],
          labels: [],
        };
      }
      return {
        ...common,
        servedBy: null,
        offices: 1,
        seats: 1,
        seatsStated: false,
        bases: ['at_large'],
        labels: [],
      };
    }
    return { ...common, servedBy: null, ...entryYield(entry), labels: districtLabels(entry) };
  });
  if (broken !== undefined) {
    return {
      ...base,
      owner,
      outcome: 'pattern_error',
      errorPath: `${broken.path}.applies_to.name_pattern`,
      ...empty,
      selectors,
    };
  }
  const offices = selectors.reduce((sum, item) => sum + item.offices, 0);
  if (offices === 0) {
    return {
      ...base,
      owner,
      outcome: 'placeholder',
      errorPath: null,
      selectors,
      offices: 1,
      byOfficeType: placeholderOnly(unit),
      collisions: [],
    };
  }
  const byType = new Map<string, SelectorTrace[]>();
  for (const item of selectors) {
    if (item.offices > 0) {
      const list = byType.get(item.officeType) ?? [];
      list.push(item);
      byType.set(item.officeType, list);
    }
  }
  const byOfficeType: OfficeTypeSeats[] = [...byType.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([officeType, items]) => ({
      officeType,
      offices: items.reduce((sum, item) => sum + item.offices, 0),
      seats: items.reduce((sum, item) => sum + item.seats, 0),
      seatsStated: items.every((item) => item.seatsStated),
      bases: [...new Set(items.flatMap((item) => item.bases))].sort(byteOrder),
      entries: items.map((item) => item.key),
    }));
  const collisions: SelectorCollision[] = [];
  for (const [officeType, items] of [...byType.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const giving = items.filter((item) => !item.placeholder);
    const atLarge = giving.filter((item) => item.bases.includes('at_large'));
    for (const title of new Set(atLarge.map((item) => item.title))) {
      const same = atLarge.filter((item) => item.title === title);
      if (same.length > 1) {
        collisions.push({ officeType, basis: 'at_large', entries: same.map((item) => item.key) });
      }
    }
    const byLabel = new Map<string, string[]>();
    for (const item of giving) {
      for (const label of item.labels) {
        const keys = byLabel.get(label) ?? [];
        keys.push(item.key);
        byLabel.set(label, keys);
      }
    }
    const shared = new Set<string>();
    for (const keys of byLabel.values()) {
      if (keys.length > 1) {
        shared.add(JSON.stringify(keys));
      }
    }
    for (const keys of shared) {
      collisions.push({ officeType, basis: 'by_district', entries: JSON.parse(keys) as string[] });
    }
  }
  return {
    ...base,
    owner,
    outcome: 'offices',
    errorPath: null,
    selectors,
    offices,
    byOfficeType,
    collisions,
  };
}
