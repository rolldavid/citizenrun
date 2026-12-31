// Precinct committee offices on the 2020 voting districts (PIPE-expand step 6 as PIPE-precincts
// extends it, D-318): the targets of a county party's precinct entry, one per actual voting district
// of the county, their titles, and the seat count a cited seats rule states.
import type { BDistrict, FieldMetaRow } from '@citizenrun/shared';
import { parseStatePrecinctKey, precinctMapLabel } from '../../sources/precinct-keys.ts';
import { cityEd } from '../../sources/nyc-precincts.ts';
import type { EntryTarget } from './offices.ts';
import type { ExpandUnit } from './units.ts';

/** The key prefix of stage 1's voting districts: `tiger:vtd:<GEOID20>`. */
export const VTD_PREFIX = 'tiger:vtd:';

/** The office type whose county stand-in a county of actual voting districts replaces. */
export const PRECINCT_OFFICE_TYPE = 'party-precinct-committee';

/** The office type for elected precinct election-board offices (e.g., Judge & Inspector of Elections). */
export const ELECTION_BOARD_OFFICE_TYPE = 'county-clerk';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The county GEOID of a `tiger:vtd:` or `precinct:<ST>:<COUNTY>:<CODE>` key; else null. */
export function vtdCounty(districtKey: string): string | null {
  const parsed = parseStatePrecinctKey(districtKey);
  if (parsed !== null) return parsed.county;
  if (!districtKey.startsWith(VTD_PREFIX)) {
    return null;
  }
  const county = districtKey.slice(VTD_PREFIX.length, VTD_PREFIX.length + 5);
  return /^\d{5}$/.test(county) ? county : null;
}

/** The label part of a voting district's name `Precinct <label> (<year> map)`; else the name. */
export function vtdName20(name: string): string {
  return precinctMapLabel(name) ?? name;
}

/** `<entry title>, Precinct <NAME20>`: the filled entry title and the voting district's name. */
export function precinctTitle(entryTitle: string, name20: string): string {
  return `${entryTitle}, Precinct ${name20}`;
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

/** Words that make a stated number a bound or a part rather than the count. */
const OPEN_WORDS = new Set(['more', 'least', 'additional', 'up', 'minimum', 'maximum', 'most']);

/**
 * The seat count a seats rule states as a whole token (`two members` → 2, `one per precinct per
 * party` → 1); null when it states none, more than one number (`one precinct committeeman and one
 * precinct committeewoman`), or an open count (`one or more`, `at least two`).
 */
export function seatsFromRule(seatsRule: string): number | null {
  const words = seatsRule
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '');
  if (words.some((w) => OPEN_WORDS.has(w))) {
    return null;
  }
  const numbers: number[] = [];
  for (const word of words) {
    if (/^\d+$/.test(word)) {
      numbers.push(Number(word));
    } else {
      const n = NUMBER_WORDS[word];
      if (n !== undefined) {
        numbers.push(n);
      }
    }
  }
  const [only] = numbers;
  if (numbers.length !== 1 || only === undefined || only < 1 || only > 1000) {
    return null;
  }
  return only;
}

/** The state's voting districts of one county, by key in byte order. */
export function countyVtds(
  state: string,
  county: string,
  vtdDistricts: readonly BDistrict[],
): readonly BDistrict[] {
  return vtdDistricts
    .filter((d) => d.jurisdiction_key === `state:${state}` && vtdCounty(d.source_key) === county)
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * The precinct districts for one county of a government unit (`county-clerk` election board), in
 * key order. When current state precinct units (`precinct:<ST>:<COUNTY>:`) exist for the county,
 * only those are returned so historical `tiger:vtd:` districts never duplicate them.
 */
export function countyPrecinctsForUnit(
  state: string,
  county: string,
  districts: readonly BDistrict[],
): readonly BDistrict[] {
  const inCounty = countyVtds(state, county, districts);
  const current = inCounty.filter((d) => parseStatePrecinctKey(d.source_key) !== null);
  return current.length > 0 ? current : inCounty;
}

/**
 * One target per precinct district of the county, on the county or consolidated city unit: used
 * for elected precinct election-board offices (`Judge of Elections`, `Inspector of Elections`).
 */
export function unitPrecinctTargets(input: {
  readonly state: string;
  readonly county: string;
  readonly unit: ExpandUnit;
  readonly districts: readonly BDistrict[];
}): { readonly district: BDistrict; readonly target: EntryTarget }[] {
  return countyPrecinctsForUnit(input.state, input.county, input.districts).map((d) => ({
    district: d,
    target: {
      censusActive: input.unit.censusActive,
      jurisdictionKey: input.unit.key,
      jurisdictionName: input.unit.name,
      jurisdictionKind: input.unit.kind,
      ownDistrictKey: d.source_key,
      exactViaKeys:
        d.geometry_quality === 'exact' ? [d.source_key] : [`tiger:county:${input.county}`],
      placeGeoid: input.unit.placeGeoid,
      countyGeoid: input.county,
      population: null,
      specialDistrictFunction: input.unit.functionName,
      party: null,
      statewide: false,
    },
  }));
}

/**
 * One target per voting district of the county, on the county party jurisdiction: the district is
 * the office's own and its exact lookup district, so the office reads as the precinct it is.
 */
export function precinctTargets(input: {
  readonly state: string;
  readonly county: string;
  readonly party: string;
  readonly vtdDistricts: readonly BDistrict[];
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string;
  readonly selection: NonNullable<EntryTarget['party']>['selection'];
  readonly meta: FieldMetaRow;
}): EntryTarget[] {
  return countyVtds(input.state, input.county, input.vtdDistricts).map((d) => ({
    jurisdictionKey: input.jurisdictionKey,
    jurisdictionName: input.jurisdictionName,
    jurisdictionKind: 'party',
    ownDistrictKey: d.source_key,
    exactViaKeys:
      d.geometry_quality === 'county_approx' && cityEd(d.source_key)
        ? ['tiger:county:' + input.county]
        : [d.source_key],
    placeGeoid: null,
    countyGeoid: input.county,
    population: null,
    party: { key: input.party, selection: input.selection, meta: input.meta },
    statewide: false,
  }));
}
