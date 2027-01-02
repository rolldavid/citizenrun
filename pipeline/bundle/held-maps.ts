// A precinct map that is incomplete or mixed goes back alone: its rows come from the last accepted
// edition, and the rest of the state stays fresh (PIPE-bundle-writer step 5b).
import type { BGeometry, BOffice } from '@citizenrun/shared';
import { oregonMaps } from '../sources/or-precincts.ts';
import { NYC_ED, legacyCityVtd } from '../sources/nyc-precincts.ts';
import { TX_26P } from '../sources/tx-precincts.ts';
import { STATE_PRECINCT_PREFIX } from '../sources/precinct-keys.ts';
import { WA_MAP } from '../sources/wa-precincts.ts';
import { vtdCounty } from '../stages/expand/precincts.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import { stillUnseated, withoutEndedTerms } from './fallback.ts';
import type { AcceptedEdition } from './fallback.ts';
import { holdInvalidStateRows, rowCounts, settleScopes } from './row-hold.ts';
import type { DroppedKeys, HeldRow } from './row-hold.ts';
import { addCuts } from './row-repair.ts';
import type { RowCuts } from './row-repair.ts';
import type { StatePrecinctMapCheckSpec } from './state-precincts.ts';

/** The type of an office elected precinct by precinct in a party's committee. */
export const PRECINCT_OFFICE_TYPE = 'party-precinct-committee';

/** One precinct map: the election districts it draws and the party units that elect by it. */
export type PrecinctMap = {
  readonly name: string;
  readonly state: string;
  readonly unit: (jurisdictionKey: string) => boolean;
  /** Its districts, and those of the Census in their place. */
  readonly district: (key: string) => boolean;
};

function wholeState(state: string, geoid: string, prefix: string): PrecinctMap {
  return {
    name: state,
    state,
    unit: (key) => key.startsWith(`party:${state}:`),
    district: (key) => key.startsWith(prefix) || key.startsWith(`tiger:vtd:${geoid}`),
  };
}

export const NEW_YORK_CITY: PrecinctMap = {
  name: 'NY-city',
  state: 'NY',
  unit: (key) => key.startsWith('party:NY:') && NYC_ED.counties.has(key.split(':')[2] ?? ''),
  district: (key) => key.startsWith('precinct:NY:') || legacyCityVtd(key),
};
export const WASHINGTON = wholeState('WA', '53', WA_MAP.prefix);
export const TEXAS = wholeState('TX', '48', TX_26P.prefix);

export function oregonCounty(county: string): PrecinctMap {
  return {
    name: `OR-${county}`,
    state: 'OR',
    unit: (key) => key.startsWith(`party:OR:${county}:`),
    district: (key) =>
      key.startsWith(oregonMaps.find((map) => map.county === county)?.prefix ?? ' ') ||
      key.startsWith(`tiger:vtd:${county}`),
  };
}

/** The map of an entry of the precinct map register: the whole state, or the counties it lists. */
export function registeredMap(
  spec: Pick<StatePrecinctMapCheckSpec, 'state' | 'state_fips' | 'counties'>,
): PrecinctMap {
  const { state } = spec;
  const prefix = `${STATE_PRECINCT_PREFIX}${state}:`;
  if (spec.counties === undefined) return wholeState(state, spec.state_fips, prefix);
  const counties = new Set(spec.counties);
  return {
    name: state,
    state,
    unit: (key) => key.startsWith(`party:${state}:`) && counties.has(key.split(':')[2] ?? ''),
    district: (key) => key.startsWith(prefix) || counties.has(vtdCounty(key) ?? ''),
  };
}

/** A map that failed its check, and whether the edition before has it, so that its rows come back. */
export type HeldPrecinctMap = {
  readonly state: string;
  readonly rule: string;
  readonly map: PrecinctMap;
  readonly restore: boolean;
};

/** True for a precinct committee office of the map, by its unit or its district. */
export function isOfMap(
  map: PrecinctMap,
  office: Pick<BOffice, 'office_type_id' | 'jurisdiction_key' | 'district_key'>,
): boolean {
  return (
    office.office_type_id === PRECINCT_OFFICE_TYPE &&
    (map.unit(office.jurisdiction_key) || map.district(office.district_key))
  );
}

/**
 * The rows of the map in `rows`, with their people, those of `unseated` whose holding of the map went
 * earlier, and what is known of them.
 */
function rowsOfMap(
  map: PrecinctMap,
  rows: AssembledRows,
  unseated: ReadonlySet<string>,
): AssembledRows {
  const keys = (list: readonly { readonly source_key: string }[]) =>
    new Set(list.map((row) => row.source_key));
  const districts = rows.districts.filter((row) => map.district(row.source_key));
  const offices = rows.offices.filter((row) => isOfMap(map, row));
  const drawn = keys(districts);
  const seats = keys(offices);
  const elections = rows.elections.filter((row) => seats.has(row.office_key));
  const choices = keys(elections);
  const officeholders = rows.officeholders.filter((row) => seats.has(row.office_key));
  const holders = new Set(stillUnseated(rows, unseated));
  for (const row of officeholders) holders.add(row.person_key);
  return {
    ...emptyRows(),
    districts,
    district_fallbacks: rows.district_fallbacks.filter((row) => drawn.has(row.district_key)),
    district_registrations: (rows.district_registrations ?? []).filter((row) =>
      drawn.has(row.district_key),
    ),
    offices,
    office_powers: rows.office_powers.filter((row) => seats.has(row.office_key)),
    office_pay_years: rows.office_pay_years.filter((row) => seats.has(row.office_key)),
    elections,
    filing_tracks: rows.filing_tracks.filter((row) => choices.has(row.election_key)),
    results: rows.results.filter((row) => seats.has(row.office_key)),
    officeholders,
    people: rows.people.filter((row) => holders.has(row.source_key)),
    person_aliases: rows.person_aliases.filter((row) => holders.has(row.person_key)),
    campaign_links: (rows.campaign_links ?? []).filter((row) => holders.has(row.subject_key)),
    contact_points: (rows.contact_points ?? []).filter(
      (row) => row.owner_kind === 'office' && seats.has(row.owner_key),
    ),
  };
}

/**
 * Why the old rows of a map cannot stand among the fresh ones, or null: each needs its unit, its
 * district and its shape.
 */
function missingOf(
  old: AssembledRows,
  shapes: ReadonlyMap<string, BGeometry>,
  fresh: { readonly units: ReadonlySet<string>; readonly districts: ReadonlySet<string> },
): string | null {
  const own = new Set(old.districts.map((row) => row.source_key));
  const drawn = (key: string) => own.has(key) || fresh.districts.has(key);
  if (old.offices.length === 0) return 'no_offices';
  if (
    old.offices.some((row) => !fresh.units.has(row.jurisdiction_key)) ||
    old.districts.some((row) => !fresh.units.has(row.jurisdiction_key))
  )
    return 'no_unit';
  if (
    old.offices.some((row) => !drawn(row.district_key)) ||
    old.district_fallbacks.some((row) => !drawn(row.via_district_key))
  )
    return 'no_district';
  if (old.districts.some((row) => shapes.get(row.source_key)?.geom_hash !== row.geom_hash))
    return 'no_shape';
  return null;
}

type KeyedRow = { readonly source_key: string };

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

const byKey = (a: KeyedRow, b: KeyedRow): number => {
  if (a.source_key === b.source_key) return 0;
  if (!hasHighCodeUnit(a.source_key) && !hasHighCodeUnit(b.source_key)) {
    return a.source_key < b.source_key ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a.source_key, 'utf8'), Buffer.from(b.source_key, 'utf8'));
};

/** The rows and shapes of a state with its held maps in them, or why they cannot come back alone. */
export type RestoredMaps =
  | {
      readonly ok: true;
      readonly rows: AssembledRows;
      readonly geometry: readonly BGeometry[];
      /** Who lost a holding of a map now, by the name of the map. */
      readonly people: ReadonlyMap<string, readonly string[]>;
      readonly heldRows: readonly HeldRow[];
      readonly clearedRows: readonly HeldRow[];
      readonly dropped: readonly DroppedKeys[];
      readonly cuts: RowCuts;
    }
  | { readonly ok: false; readonly map: PrecinctMap; readonly reason: string };

/**
 * The rows and shapes of one state, which have nothing of its maps `maps` (`applyPrecinctRamp`), with
 * those of the accepted edition, repaired and scanned as fresh rows are. A person of `people`, those
 * the new edition has a row of, keeps that one. `unseated` are those whose holding of a map went
 * earlier, by its name.
 */
export function restoreHeldMaps(
  fresh: { readonly rows: AssembledRows; readonly geometry: readonly BGeometry[] },
  accepted: Pick<AcceptedEdition, 'rows' | 'geometry'>,
  maps: readonly PrecinctMap[],
  people: ReadonlySet<string>,
  today: string,
  unseated: (map: string) => ReadonlySet<string>,
): RestoredMaps {
  const known = {
    units: new Set(fresh.rows.jurisdictions.map((row) => row.source_key)),
    districts: new Set(fresh.rows.districts.map((row) => row.source_key)),
  };
  const cuts: RowCuts = new Map();
  const heldRows: HeldRow[] = [];
  const clearedRows: HeldRow[] = [];
  const dropped: DroppedKeys[] = [];
  const back: AssembledRows[] = [];
  const lost = new Map<string, readonly string[]>();
  const geometry = [...fresh.geometry];
  for (const map of maps) {
    const own = rowsOfMap(map, accepted.rows, unseated(map.name));
    const { rows: before, people: now } = withoutEndedTerms(
      {
        ...own,
        people: own.people.filter((row) => !people.has(row.source_key)),
        person_aliases: own.person_aliases.filter((row) => !people.has(row.person_key)),
        campaign_links: (own.campaign_links ?? []).filter((row) => !people.has(row.subject_key)),
      },
      today,
      cuts,
    );
    lost.set(map.name, now);
    const scanned = holdInvalidStateRows(map.state, before, emptyRows());
    // As in a state that falls back, there is nothing older to take for a value taken out.
    const settled = settleScopes([
      { state: map.state, before: rowCounts(before), ...scanned, cleared: new Map() },
    ]);
    const old = settled.rows[0] ?? scanned.rows;
    const drawn = new Set(old.districts.map((row) => row.source_key));
    const shapes = (accepted.geometry.get(map.state) ?? []).filter((row) =>
      drawn.has(row.source_key),
    );
    const reason =
      settled.failures[0]?.reason ??
      missingOf(old, new Map(shapes.map((row) => [row.source_key, row])), known);
    if (reason !== null) return { ok: false, map, reason };
    heldRows.push(...scanned.heldRows);
    clearedRows.push(...scanned.clearedRows);
    dropped.push(scanned.dropped);
    addCuts(cuts, scanned.cuts);
    addCuts(cuts, settled.cuts);
    back.push(old);
    for (const shape of shapes) geometry.push(shape);
  }
  const rows: AssembledRows = { ...fresh.rows };
  for (const table of Object.keys(emptyRows()) as (keyof AssembledRows)[]) {
    const old = back.flatMap((own) => (own[table] ?? []) as readonly KeyedRow[]);
    if (old.length === 0) continue;
    const merged = new Map(old.map((row) => [row.source_key, row]));
    for (const row of (fresh.rows[table] ?? []) as readonly KeyedRow[]) {
      merged.set(row.source_key, row);
    }
    (rows as Record<string, unknown>)[table] = [...merged.values()].sort(byKey);
  }
  return {
    ok: true,
    rows,
    geometry: geometry.sort(byKey),
    people: lost,
    heldRows,
    clearedRows,
    dropped,
    cuts,
  };
}
