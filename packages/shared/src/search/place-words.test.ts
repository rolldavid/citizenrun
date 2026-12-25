import { describe, expect, it } from 'vitest';
import { normalizeQuery } from './normalize.ts';
import { placeNames, placesInQuery } from './place-words.ts';
import type { NamedPlace } from './place-words.ts';
import { stateOfPowers } from './state-words.ts';

const place = (
  name: string,
  state: string,
  population: number,
  kind: NamedPlace['kind'] = 'city',
): NamedPlace => ({ id: `${name}, ${state}`, name, kind, state, population });

const PLACES = [
  place('Chicago city', 'IL', 2_700_000),
  place('Chicago township', 'ND', 38, 'township'),
  place('Durham city', 'NC', 300_000),
  place('Durham County', 'NC', 340_000, 'county'),
  place('Durham town', 'NH', 15_000, 'township'),
  place('Los Angeles city', 'CA', 3_900_000),
  place('Los Angeles County', 'CA', 9_800_000, 'county'),
  place('Maricopa city', 'AZ', 58_000),
  place('Maricopa County', 'AZ', 4_400_000, 'county'),
  place('Springfield city', 'MO', 169_000),
  place('Springfield city', 'MA', 155_000),
  place('Springfield city', 'IL', 114_000),
  place('Springfield city', 'OR', 62_000),
  place('Springfield city', 'OH', 58_000),
  place('Portland city', 'OR', 650_000),
  place('Portland city', 'ME', 68_000),
  place('Reading city', 'PA', 95_000),
  place('Mobile city', 'AL', 187_000),
  place('Orange city', 'CA', 139_000),
  place('City of Orange township', 'NJ', 34_000, 'township'),
  place('Orange County', 'CA', 3_200_000, 'county'),
  place('Justice village', 'IL', 12_000),
  place('Homestead city', 'FL', 80_000),
  place('White House city', 'TN', 13_000),
  place('Kansas City city', 'MO', 508_000),
  place('Kansas City city', 'KS', 156_000),
  place('Virginia Beach city', 'VA', 459_000),
  place('St. Louis city', 'MO', 301_000),
  place('Winston-Salem city', 'NC', 249_000),
  place('Nashville-Davidson metropolitan government', 'TN', 687_000),
  place('Boise City city', 'ID', 235_000),
  place('Rapid City city', 'SD', 78_000),
  place('Smith County', 'TX', 240_000, 'county'),
  place('Warren city', 'MI', 139_000),
  place('Truckee town', 'CA', 16_000),
  place('Hearing town', 'ZZ', 900),
];

/** What the database answers: the places of the asked names. */
function found(raw: string) {
  const normalized = normalizeQuery(raw) ?? '';
  const asked = stateOfPowers(raw, normalized);
  const { names, starts } = placeNames(normalized);
  const held = PLACES.filter(({ name }) => {
    const lower = name.toLowerCase();
    return names.includes(lower) || starts.some((start) => lower.startsWith(start));
  });
  const read = placesInQuery({ raw, normalized, asked, found: held });
  return read === null ? null : [read.places.map((row) => row.id), read.rest];
}

describe('placesInQuery', () => {
  it.each([
    ['police budget chicago', ['Chicago city, IL'], 'police budget'],
    ['Chicago police budget', ['Chicago city, IL'], 'police budget'],
    ['who sets the police budget in chicago', ['Chicago city, IL'], 'who sets the police budget'],
    ['police budget city of chicago', ['Chicago city, IL'], 'police budget'],
    ['police budget chicago il', ['Chicago city, IL'], 'police budget'],
    ['police budget chicago, illinois', ['Chicago city, IL'], 'police budget'],
    ['property taxes durham county', ['Durham County, NC'], 'property taxes'],
    ['property taxes durham', ['Durham city, NC'], 'property taxes'],
    ['property taxes durham nh', ['Durham town, NH'], 'property taxes'],
    ['rent los angeles', ['Los Angeles city, CA'], 'rent'],
    ['rent los angeles county', ['Los Angeles County, CA'], 'rent'],
    ['sheriff budget maricopa', ['Maricopa County, AZ'], 'sheriff budget'],
    ['zoning boise', ['Boise City city, ID'], 'zoning'],
    ['zoning truckee', ['Truckee town, CA'], 'zoning'],
    ['zoning portland', ['Portland city, OR'], 'zoning'],
    ['zoning portland me', ['Portland city, ME'], 'zoning'],
    ['zoning st louis', ['St. Louis city, MO'], 'zoning'],
    ['zoning saint louis', ['St. Louis city, MO'], 'zoning'],
    ['zoning winston salem', ['Winston-Salem city, NC'], 'zoning'],
    ['zoning nashville', ['Nashville-Davidson metropolitan government, TN'], 'zoning'],
    ['chicago city council', ['Chicago city, IL'], 'city council'],
    ['durham county commissioner', ['Durham County, NC'], 'county commissioner'],
  ])('%s', (text, places, rest) => {
    expect(found(text)).toEqual([places, rest]);
  });

  it('a name with the name of a state in it is the place', () => {
    expect(found('police budget kansas city')).toEqual([['Kansas City city, MO'], 'police budget']);
    expect(found('police budget kansas city kansas')).toEqual([
      ['Kansas City city, KS'],
      'police budget',
    ]);
    expect(found('virginia beach zoning')).toEqual([['Virginia Beach city, VA'], 'zoning']);
  });

  it('shows the largest of a name, and those nearly as large', () => {
    expect(found('zoning springfield')).toEqual([
      ['Springfield city, MO', 'Springfield city, MA', 'Springfield city, IL'],
      'zoning',
    ]);
    expect(found('zoning springfield ohio')).toEqual([['Springfield city, OH'], 'zoning']);
  });

  it.each([
    'reading scores',
    'Reading scores',
    'READING SCORES',
    'mobile homes',
    'orange line',
    'homestead exemption florida',
    'criminal justice illinois',
    'white house budget',
    'public hearing',
    'senator warren',
    'judge smith',
    'mayor smith',
    'rapid transit',
    'affordable housing near me',
    'chicago',
    'chicago il',
    'property taxes texas',
  ])('%s names no place to look in', (text) => {
    expect(found(text)).toBeNull();
  });

  it.each([
    ['school taxes reading pa', ['Reading city, PA'], 'school taxes'],
    ['school taxes in Reading', ['Reading city, PA'], 'school taxes'],
    ['school taxes city of reading', ['Reading city, PA'], 'school taxes'],
    ['city of orange water rates', ['Orange city, CA'], 'water rates'],
    ['senator from warren', ['Warren city, MI'], 'senator'],
    ['judge smith county', ['Smith County, TX'], 'judge'],
    ['mobile mayor', ['Mobile city, AL'], 'mayor'],
    ['orange county taxes', ['Orange County, CA'], 'taxes'],
    ['village of justice water', ['Justice village, IL'], 'water'],
  ])('with a clear sign it does: %s', (text, places, rest) => {
    expect(found(text)).toEqual([places, rest]);
  });
});
