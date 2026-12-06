// The units a pay register joins (PIPE-pay step 2): the state's units of the Census listing, keyed
// by PID6 and by name within a county and kind. A register that carries no Census id joins a unit
// only by an exact match of its normalised name (ruling R1 under D-942); no fuzzy or partial match.
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { UnitTypeError, unitKind } from '../stages/base/listing.ts';
import type { UnitKind } from '../stages/base/listing.ts';
import { PIPELINE_STATES } from '../lib/states.ts';

export type { UnitKind };

export type IndexedUnit = {
  readonly key: string; // census:<PID6>
  readonly kind: UnitKind;
  readonly name: string; // UNIT_NAME as listed
  readonly fipsCounty: string | null;
};

export type UnitIndex = {
  readonly state: string;
  readonly byPid6: ReadonlyMap<string, IndexedUnit>;
  /** `<kind>|<FIPS_COUNTY>|<normalised name>` to the unit keys of that name. */
  readonly byName: ReadonlyMap<string, readonly string[]>;
  /** A county's normalised name to the FIPS_COUNTY codes of the counties of that name. */
  readonly counties: ReadonlyMap<string, readonly string[]>;
};

const LEADING = ['city of', 'town of', 'village of', 'county of', 'the'];
const TRAILING = ['city', 'town', 'village', 'county', 'district'];

/**
 * A unit name as ruling R1 compares it: lower case; `&` to `and`; punctuation removed; the leading
 * words `city of`, `town of`, `village of`, `county of`, `the` and the trailing words `city`,
 * `town`, `village`, `county`, `district` removed; spaces collapsed. A name made only of those
 * words keeps its last word.
 */
export function normalizeUnitName(name: string): string {
  let words = name
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .split(/\s+/)
    .filter((word) => word !== '');
  let changed = true;
  while (changed) {
    changed = false;
    for (const lead of LEADING) {
      const parts = lead.split(' ');
      const head = words.slice(0, parts.length).join(' ');
      if (head === lead && words.length > parts.length) {
        words = words.slice(parts.length);
        changed = true;
      }
    }
    const last = words[words.length - 1];
    if (last !== undefined && words.length > 1 && TRAILING.includes(last)) {
      words = words.slice(0, -1);
      changed = true;
    }
  }
  return words.join(' ');
}

/** A register's position as a title map names it: upper case, inner spaces collapsed, trailing punctuation removed. */
export function normalizePosition(position: string): string {
  return position
    .normalize('NFC')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\p{P}\s]+$/u, '');
}

function nameKey(kind: UnitKind, fipsCounty: string | null, name: string): string {
  return `${kind}|${fipsCounty ?? ''}|${normalizeUnitName(name)}`;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else if (!list.includes(value)) {
    list.push(value);
  }
}

/**
 * True when a listing row is a unit of the state: its FIPS_STATE is the state's, or, for a code that
 * is not one of the 50 states and DC (a fixture state), its STATE column is the code.
 */
export function inState(
  row: Pick<ParsedListingRow, 'fips_state' | 'state'>,
  state: string,
): boolean {
  const fips = PIPELINE_STATES.find((entry) => entry.code === state)?.fips ?? null;
  return fips === null ? row.state === state : row.fips_state === fips;
}

/**
 * The state's unit index from the parsed Census listing: every row of the state (`inState`), its
 * kind by `unitKind` (a row whose UNIT_TYPE has no known code is left out), and the counties' names.
 */
export function buildUnitIndex(listingRows: Iterable<ParsedListingRow>, state: string): UnitIndex {
  const byPid6 = new Map<string, IndexedUnit>();
  const byName = new Map<string, string[]>();
  const counties = new Map<string, string[]>();
  for (const row of listingRows) {
    if (!inState(row, state)) {
      continue;
    }
    let kind: UnitKind;
    try {
      kind = unitKind(row);
    } catch (error) {
      if (error instanceof UnitTypeError) {
        continue;
      }
      throw error;
    }
    const unit: IndexedUnit = {
      key: `census:${row.pid6}`,
      kind,
      name: row.unit_name,
      fipsCounty: row.fips_county,
    };
    byPid6.set(row.pid6, unit);
    push(byName, nameKey(kind, row.fips_county, row.unit_name), unit.key);
    if (kind === 'county' && row.fips_county !== null) {
      push(counties, normalizeUnitName(row.unit_name), row.fips_county);
    }
  }
  return { state, byPid6, byName, counties };
}

/** The unit of a Census PID6, when the state's listing holds it. */
export function unitByPid6(index: UnitIndex, pid6: string): IndexedUnit | null {
  return index.byPid6.get(pid6) ?? null;
}

/**
 * Ruling R1: the one unit of the state whose normalised name equals the register's, within the
 * county the register names (its name matched exactly to one county of the state) and of the same
 * kind. No such unit, or a county that is not one of the state's, is `unmatched`; two or more
 * units, or two counties of the name, are `ambiguous`.
 */
export function matchUnit(
  index: UnitIndex,
  unit: { readonly name: string; readonly county: string; readonly kind: UnitKind },
): { readonly key: string } | 'unmatched' | 'ambiguous' {
  const fipsCounty = index.counties.get(normalizeUnitName(unit.county)) ?? [];
  if (fipsCounty.length === 0) {
    return 'unmatched';
  }
  if (fipsCounty.length > 1) {
    return 'ambiguous';
  }
  const keys = index.byName.get(nameKey(unit.kind, fipsCounty[0] ?? null, unit.name)) ?? [];
  if (keys.length === 0) {
    return 'unmatched';
  }
  if (keys.length > 1) {
    return 'ambiguous';
  }
  return { key: keys[0] ?? '' };
}
