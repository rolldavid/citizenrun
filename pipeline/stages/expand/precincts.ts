// Precinct committee offices on the 2020 voting districts (PIPE-expand step 6 as PIPE-precincts
// extends it, D-318): the targets of a county party's precinct entry, one per actual voting district
// of the county, their titles, and the seat count a cited seats rule states.
import type { BDistrict, FieldMetaRow } from '@citizenrun/shared';
import { washingtonPrecinct, washingtonLabel } from '../../sources/wa-precincts.ts';
import { cityEd } from '../../sources/nyc-precincts.ts';
import { texasPrecinct } from '../../sources/tx-precincts.ts';
import { oregonPrecinct } from '../../sources/or-precincts.ts';
import type { EntryTarget } from './offices.ts';

/** The key prefix of stage 1's voting districts: `tiger:vtd:<GEOID20>`. */
export const VTD_PREFIX = 'tiger:vtd:';

/** The office type whose county stand-in a county of actual voting districts replaces. */
export const PRECINCT_OFFICE_TYPE = 'party-precinct-committee';

const VTD_NAME = /^Precinct (.+) \(2020 map\)$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The county GEOID of a `tiger:vtd:` key (GEOID20 = state, county, voting district); else null. */
export function vtdCounty(districtKey: string): string | null {
  const city = cityEd(districtKey);
  if (city) return city.county;
  const washington = washingtonPrecinct(districtKey);
  if (washington) return washington.county;
  const texas = texasPrecinct(districtKey);
  if (texas) return texas.county;
  const oregon = oregonPrecinct(districtKey);
  if (oregon) return oregon.map.county;
  if (!districtKey.startsWith(VTD_PREFIX)) {
    return null;
  }
  const county = districtKey.slice(VTD_PREFIX.length, VTD_PREFIX.length + 5);
  return /^\d{5}$/.test(county) ? county : null;
}

/** The `NAME20` part of a voting district's name `Precinct <NAME20> (2020 map)`; else the name. */
export function vtdName20(name: string): string {
  return VTD_NAME.exec(name)?.[1] ?? washingtonLabel(name) ?? name;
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
