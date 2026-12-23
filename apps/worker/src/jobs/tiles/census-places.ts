import type { CensusPlace } from '@citizenrun/db';
import lines from './census-places.json' with { type: 'json' };

// The Census designated places: names the map writes where no government of its own holds the ground
// (D-1095). scripts/gen-census-places.ts writes the file from the TIGER/Line 2026 place files and the
// ACS 2020-2024 populations, both works of the United States government and free of copyright.

/** Reads one line of the file: `geoid|state|name|longitude|latitude|population`. */
function placeOf(line: string): CensusPlace {
  const [geoid = '', state = '', name = '', lng = '', lat = '', population = ''] = line.split('|');
  return {
    geoid,
    state,
    name,
    lng: Number(lng),
    lat: Number(lat),
    population: population === '' ? null : Number(population),
  };
}

/** Every Census designated place of the 50 states and DC. */
export function censusPlaces(): CensusPlace[] {
  return lines.map(placeOf);
}
