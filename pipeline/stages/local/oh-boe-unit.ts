// The jurisdiction of a row of the Ohio county boards of elections' officials list. A county's
// board also lists the towns and school districts that only reach into the county, and prints short
// names (`Fairport`), so a name the county itself does not settle is looked for in two more ways.
import { nameKey } from '@citizenrun/shared';
import { byteOrder } from '../../sources/state-local-rosters/pdf-roster-helpers.ts';
import { matchDirectoryUnit, normalizeExactTitle, schoolDistrictKey } from './directory-match.ts';
import type { DirectoryUnitRef } from './directory-match.ts';
import { ROSTER_UNCONFIRMED_DAYS } from './roster-retention.ts';

type OhioRow = Parameters<typeof matchDirectoryUnit>[0];

const MUNICIPAL_KINDS: ReadonlySet<string | null> = new Set(['city', 'village', 'municipality']);

/** Words that say what kind of district or place a name is, and not which one. */
const SCHOOL_CLASS_WORDS: ReadonlySet<string> = new Set([
  'local',
  'city',
  'ex',
  'exem',
  'exempted',
  'village',
  'school',
  'schools',
  'district',
  'dt',
  'joint',
  'consolidated',
  'community',
  'county',
  'public',
]);

/** A school district's name without its class: `Mentor Ex Vlg Sch Dist` gives `mentor`. */
export function ohioSchoolCore(name: string): string {
  return schoolDistrictKey(name)
    .split(' ')
    .filter((token) => !SCHOOL_CLASS_WORDS.has(token))
    .join(' ')
    .trim();
}

type SchoolClass = 'local' | 'city' | 'village' | null;

function schoolClass(name: string): SchoolClass {
  const tokens = new Set(schoolDistrictKey(name).split(' '));
  if (tokens.has('local')) return 'local';
  if (tokens.has('ex') || tokens.has('exem') || tokens.has('exempted')) return 'village';
  return tokens.has('city') ? 'city' : null;
}

function placeCore(name: string): string {
  return normalizeExactTitle(name)
    .replace(/\s+(?:city|village|township)$/u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function countyCore(name: string | null | undefined): string {
  return placeCore((name ?? '').replace(/\s+county$/iu, ''));
}

function only(units: readonly DirectoryUnitRef[]): string | null {
  return units.length === 1 ? (units[0]?.source_key ?? null) : null;
}

/**
 * Of the units with a name's core, the one of the printed class; without a printed class, or with
 * one the unit's own name does not state, the only one there is.
 */
function byCore(name: string, units: readonly DirectoryUnitRef[]): string | null {
  const core = ohioSchoolCore(name);
  if (core === '') return null;
  const same = units.filter((unit) => ohioSchoolCore(unit.name) === core);
  const printed = schoolClass(name);
  const fits = same.filter((unit) => {
    const own = schoolClass(unit.name);
    return printed === null || own === null || own === printed;
  });
  return (
    only(printed === null ? fits : fits.filter((u) => schoolClass(u.name) === printed)) ??
    only(fits)
  );
}

/** The one unit whose name has the printed letters, however they are parted (`Degraff`). */
function bySpacing(core: string, units: readonly DirectoryUnitRef[]): string | null {
  const letters = (text: string) => text.replaceAll(' ', '');
  return core === ''
    ? null
    : only(units.filter((unit) => letters(placeCore(unit.name)) === letters(core)));
}

/**
 * The unit of a row: the match inside the row's county; else the one unit of the county whose name
 * starts with the printed name, or the one unit of the state with exactly the printed name. Two
 * different answers are none. A township is only ever looked for in its own county.
 */
function findUnit(row: OhioRow, units: readonly DirectoryUnitRef[]): string | null {
  const inCounty = matchDirectoryUnit(row, units);
  if (inCounty !== null) {
    // `Lake Fiscal Officer` never means the county of that name.
    const kind = units.find((unit) => unit.source_key === inCounty)?.kind;
    return kind === 'county' && row.unit_kind !== 'county' ? null : inCounty;
  }
  const county = countyCore(row.unit_county);
  const countyKeys = new Set(
    units
      .filter((unit) => unit.kind === 'county' && countyCore(unit.name) === county)
      .map((unit) => unit.source_key),
  );
  if (county === '' || countyKeys.size !== 1) return null;
  const local = (unit: DirectoryUnitRef) =>
    countyCore(unit.county) === county || countyKeys.has(unit.parent_key ?? '');

  if (row.unit_kind === 'school_district') {
    const districts = units.filter((unit) => unit.kind === 'school_district');
    const own = byCore(row.unit_name, districts.filter(local));
    if (own !== null) return own;
    const core = ohioSchoolCore(row.unit_name);
    if (core === '') return null;
    const longer = only(
      districts.filter((unit) => local(unit) && ohioSchoolCore(unit.name).startsWith(`${core} `)),
    );
    const elsewhere = byCore(row.unit_name, districts);
    return longer === null || elsewhere === null ? (longer ?? elsewhere) : null;
  }

  const core = placeCore(row.unit_name);
  if (row.unit_kind === 'township') {
    return bySpacing(
      core,
      units.filter((unit) => unit.kind === 'township' && local(unit)),
    );
  }
  if (!MUNICIPAL_KINDS.has(row.unit_kind) || core === '') return null;
  const places = units.filter((unit) => unit.kind === 'city');
  if (places.some((unit) => local(unit) && placeCore(unit.name) === core)) return null;
  const respaced = bySpacing(core, places.filter(local));
  if (respaced !== null) return respaced;
  const longer = only(
    places.filter((unit) => local(unit) && placeCore(unit.name).startsWith(`${core} `)),
  );
  // `Plain City` can be the whole name of a village, or a city named Plain.
  const whole = normalizeExactTitle(row.unit_name);
  const elsewhere = only(places.filter((unit) => [core, whole].includes(placeCore(unit.name))));
  return longer === null || elsewhere === null ? (longer ?? elsewhere) : null;
}

const found = new WeakMap<readonly DirectoryUnitRef[], Map<string, string | null>>();

/** `findUnit`, once for each printed place: a county's list names every place several times. */
export function ohioBoeUnit(row: OhioRow, units: readonly DirectoryUnitRef[]): string | null {
  const known = found.get(units) ?? new Map<string, string | null>();
  found.set(units, known);
  const key = JSON.stringify([row.unit_kind, row.unit_name, row.unit_county ?? null]);
  const earlier = known.get(key);
  if (earlier !== undefined) return earlier;
  const unit = findUnit(row, units);
  known.set(key, unit);
  return unit;
}

/**
 * The exact title of the offices beside the governing body that no shared rule places: a
 * township's fiscal officer and a city's president of council, who is elected to that office and
 * holds no council seat. Null for every other office.
 */
export function ohioBoeOfficerTitle(unitName: string, officeTitle: string): string | null {
  if (/\stownship$/iu.test(unitName) && /\bfiscal officer$/iu.test(officeTitle)) {
    return `${unitName} Fiscal Officer`;
  }
  return /^president of council$/iu.test(officeTitle) ? `${unitName} President of Council` : null;
}

type OfficerHolding = {
  readonly directory?: string;
  readonly officeKey: string;
  readonly first: string | null;
  readonly last: string | null;
  readonly proof: { readonly checked_at: string };
};

/**
 * The holdings without those of `directory` on an office of one seat for which a source of the same
 * weeks or a later one names a different person. A list handed over once is used until the printed
 * end of the term, and two names for one seat would leave it empty, so the list fills and confirms
 * such an office and never argues with a source that is still read. Boards need no such rule: the
 * merge fills their seats from the newer list.
 */
export function withoutReplacedOfficers<T extends OfficerHolding>(
  holdings: readonly T[],
  directory: string,
  oneSeat: ReadonlySet<string>,
): T[] {
  const others = new Map<string, T[]>();
  for (const holding of holdings) {
    if (holding.directory === directory || !oneSeat.has(holding.officeKey)) continue;
    const named = others.get(holding.officeKey);
    if (named === undefined) others.set(holding.officeKey, [holding]);
    else named.push(holding);
  }
  return holdings.filter((holding) => {
    if (holding.directory !== directory) return true;
    const person = nameKey(holding.first, holding.last);
    return !(others.get(holding.officeKey) ?? []).some(
      (other) =>
        nameKey(other.first, other.last) !== person &&
        Date.parse(other.proof.checked_at) >
          Date.parse(holding.proof.checked_at) - ROSTER_UNCONFIRMED_DAYS * 86_400_000,
    );
  });
}

type CountyHolding = {
  readonly directory?: string;
  readonly officeKey: string;
  readonly proof: { readonly source_url: string | null };
};

/**
 * The holdings with those of `directory` from one county's page for each office. A town or district
 * that crosses a county line stands on the lists of both counties, each with its own spelling of
 * the names, and together they would name more people than the board has seats. The place's own
 * county (`homePage`) goes first; without it the page that names the most people, then the first by
 * address.
 */
export function oneCountyForEachOffice<T extends CountyHolding>(
  holdings: readonly T[],
  directory: string,
  homePage: (officeKey: string) => string | null,
): T[] {
  const pages = new Map<string, Map<string, number>>();
  for (const { directory: from, officeKey, proof } of holdings) {
    if (from !== directory) continue;
    const people = pages.get(officeKey) ?? new Map<string, number>();
    const page = proof.source_url ?? '';
    pages.set(officeKey, people.set(page, (people.get(page) ?? 0) + 1));
  }
  const chosen = new Map<string, string>();
  for (const [officeKey, people] of pages) {
    const home = homePage(officeKey);
    const [most] = [...people].sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]));
    chosen.set(officeKey, home !== null && people.has(home) ? home : (most?.[0] ?? ''));
  }
  return holdings.filter(
    (holding) =>
      holding.directory !== directory ||
      (holding.proof.source_url ?? '') === chosen.get(holding.officeKey),
  );
}
