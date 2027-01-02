// The four joins on each pilot state's fixture (D-311): listing rows, TIGER attribute tables and
// school-finance rows cut from the real files. The expected pairs are written by hand from them.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadUnitOverrides } from '../../lib/data-files.ts';
import { readListing } from '../../sources/census-gus.ts';
import type { ParsedListingRow } from '../../sources/census-gus.ts';
import { readSchoolFinance } from '../../sources/school-finance.ts';
import { readDbfBytes } from '../../sources/tiger.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  cityCousubs,
  featureId,
  iowaTownshipCousubs,
  joinRateCheck,
  joinUnits,
  kansasTownshipCousubs,
  refusedPlaceOverrides,
  unjoinedConnecticutTowns,
} from './joins.ts';
import type { JoinLayer, JoinUnit, TigerGeoids } from './joins.ts';
import { fallbackRows } from './districts.ts';
import { applyUnitOverrides, isUnitEndedOn, isUnitOverrideActive, unitKind } from './listing.ts';

const JOINS = join(import.meta.dirname, '..', '..', '__fixtures__', 's01', 'joins');
const LAYERS: readonly JoinLayer[] = [
  'county',
  'place',
  'cousub',
  'concity',
  'unsd',
  'elsd',
  'scsd',
];

async function bytes(st: string, file: string): Promise<Buffer> {
  return Buffer.from((await readSavedSample(join(JOINS, st, file))).bytes);
}

async function fixture(st: string) {
  const units: JoinUnit[] = [];
  for await (const row of readListing(Readable.from([await bytes(st, 'listing.xlsx')]))) {
    units.push({ ...row, kind: unitKind(row) });
  }
  const sets: Partial<Record<JoinLayer, Set<string>>> = {};
  for (const layer of LAYERS) {
    const file = `${layer}.dbf`;
    sets[layer] = new Set(
      existsSync(join(JOINS, st, file))
        ? (await readDbfBytes(await bytes(st, file), ['GEOID'])).map((row) => String(row['GEOID']))
        : [],
    );
  }
  const nces = await readSchoolFinance(Readable.from([await bytes(st, 'elsec24t.xlsx')]));
  return { units, tiger: sets as TigerGeoids, nces };
}

async function pairs(st: string): Promise<Record<string, string>> {
  const { units, tiger, nces } = await fixture(st);
  const result = joinUnits(units, tiger, nces);
  return Object.fromEntries([...result.joins].map(([pid6, ref]) => [pid6, featureId(ref)]));
}

/** Each state's expected joins, PID6 to `<layer>:<GEOID>`, read by hand from its fixture files. */
const EXPECTED: Record<string, Record<string, string>> = {
  nc: {
    // Counties: FIPS_STATE 37 and FIPS_COUNTY against the county GEOID.
    '109973': 'county:37003',
    '109978': 'county:37023',
    '109985': 'county:37047',
    '109989': 'county:37059',
    '109995': 'county:37073',
    '109998': 'county:37083',
    '110002': 'county:37095',
    '110009': 'county:37121',
    '110024': 'county:37179',
    '110029': 'county:37193',
    // Municipalities: 37 and FIPS_PLACE against the place GEOID.
    '110034': 'place:3730260',
    '110035': 'place:3763680',
    '110036': 'place:3738200',
    '110037': 'place:3770380',
    '110038': 'place:3703500',
    '110039': 'place:3735360',
    '110040': 'place:3747860',
    '110044': 'place:3744100',
    '110047': 'place:3714100',
    '110050': 'place:3725380',
    // Dependent school systems: PID6 to NCESID to the unified district GEOID. The three
    // community colleges (109977, 109980, 109984) have no NCESID and join nothing.
    '109974': 'unsd:3700210',
    '109976': 'unsd:3700360',
    '109979': 'unsd:3700480',
    '109983': 'unsd:3700780',
    '109986': 'unsd:3704920',
    '109988': 'unsd:3700011',
    '109993': 'unsd:3701320',
  },
  wa: {
    '114606': 'county:53013',
    '114607': 'county:53031',
    '114608': 'county:53045',
    '114610': 'county:53071',
    '136093': 'county:53011',
    '136094': 'county:53019',
    '136095': 'county:53025',
    '136096': 'county:53043',
    '136097': 'county:53059',
    '136098': 'county:53065',
    '114611': 'place:5339510',
    '114612': 'place:5356450',
    '114615': 'place:5340245',
    '114616': 'place:5342800',
    '114617': 'place:5353545',
    '114618': 'place:5327855',
    '114621': 'place:5346895',
    '114622': 'place:5350360',
    '114624': 'place:5305210',
    '114625': 'place:5333805',
    // Independent school districts: PID6 to NCESID to the unified district GEOID.
    '114841': 'unsd:5300450',
    '114842': 'unsd:5307380',
    '114843': 'unsd:5300280',
    '114844': 'unsd:5306630',
    '114845': 'unsd:5307320',
    '114846': 'unsd:5302910',
    '114847': 'unsd:5301200',
    '114849': 'unsd:5300720',
    '114850': 'unsd:5308370',
    '114851': 'unsd:5306000',
  },
  tx: {
    '113467': 'county:48003',
    '113469': 'county:48025',
    '113472': 'county:48039',
    '113476': 'county:48075',
    '113478': 'county:48101',
    '113481': 'county:48133',
    '113482': 'county:48155',
    '113485': 'county:48169',
    '113491': 'county:48199',
    '113498': 'county:48225',
    '113535': 'place:4827300',
    '113536': 'place:4811380',
    '113537': 'place:4880728',
    '113538': 'place:4834532',
    '113539': 'place:4815196',
    '113540': 'place:4876240',
    '113542': 'place:4868456',
    '113543': 'place:4834508',
    '113545': 'place:4842388',
    '113548': 'place:4879672',
    // School units: the five independent districts and Shepherd ISD (DEP tab) are unified districts; the four charter schools (221571, 248837, 248838, 248841) have NCESIDs no school district layer holds.
    '114153': 'unsd:4813200',
    '114154': 'unsd:4819770',
    '114155': 'unsd:4808280',
    '114156': 'unsd:4817040',
    '114157': 'unsd:4846080',
    '211062': 'unsd:4840020',
  },
  la: {
    '105614': 'county:22027',
    '105623': 'county:22039',
    '105663': 'county:22081',
    '105676': 'county:22093',
    '105725': 'county:22127',
    '127793': 'county:22001',
    '127794': 'county:22031',
    '127795': 'county:22041',
    '127796': 'county:22063',
    '127797': 'county:22067',
    '105727': 'place:2264100',
    '105728': 'place:2253370',
    '105729': 'place:2248750',
    '105731': 'place:2213260',
    '105732': 'place:2206925',
    '105734': 'place:2257590',
    '105737': 'place:2237445',
    '105740': 'place:2280815',
    '105741': 'place:2238775',
    '105743': 'place:2245040',
    // Parish school districts; the Recovery School District (228229) has an NCESID no layer holds.
    '105811': 'unsd:2200030',
    '105812': 'unsd:2200120',
    '105813': 'unsd:2200180',
    '105814': 'unsd:2200270',
    '105815': 'unsd:2200330',
  },
  va: {
    '114501': 'county:51001',
    '114507': 'county:51021',
    '114509': 'county:51031',
    '114514': 'county:51059',
    '114524': 'county:51125',
    '114530': 'county:51177',
    '114537': 'county:51195',
    '136002': 'county:51005',
    '136003': 'county:51025',
    '136004': 'county:51029',
    '114538': 'place:5108120',
    '114539': 'place:5159336',
    '114540': 'place:5170576',
    '114541': 'place:5161896',
    '114542': 'place:5136008',
    '114544': 'place:5140536',
    '114545': 'place:5167208',
    '114547': 'place:5151448',
    '114548': 'place:5143176',
    '114549': 'place:5124752',
    // Dependent school systems; the medical school on the School District tab (140687) has no NCESID.
    '114503': 'unsd:5100180',
    '114504': 'unsd:5100240',
    '114505': 'unsd:5100300',
    '114506': 'unsd:5100330',
    '114508': 'unsd:5100420',
  },
};

describe('the four joins match on each pilot state fixture', () => {
  for (const st of Object.keys(EXPECTED)) {
    it(st.toUpperCase(), async () => {
      expect(await pairs(st)).toEqual(EXPECTED[st]);
    });
  }

  it('never joins a county through its placeholder FIPS_PLACE, nor a unit by name', async () => {
    const { units, tiger, nces } = await fixture('nc');
    const county = units.find((unit) => unit.kind === 'county');
    if (county === undefined) throw new Error('no county');
    // A place GEOID made from the county row's placeholder FIPS_PLACE (99 and the county code).
    const placeholder = new Set([...tiger.place, `${county.fips_state}${county.fips_place ?? ''}`]);
    const result = joinUnits(
      [{ ...county, fips_county: null }],
      { ...tiger, place: placeholder },
      nces,
    );
    expect(result.joins.size).toBe(0);
    expect(result.counts.county).toEqual({ units: 1, matched: 0 });
  });

  it('a municipality not in PLACE joins CONCITY, and the smaller PID6 owns a shared feature', () => {
    const unit = (pid6: string): JoinUnit => ({
      pid6,
      tab: 'General Purpose',
      kind: 'city',
      fips_state: '99',
      fips_county: '001',
      fips_place: '52004',
    });
    const empty = new Set<string>();
    const tiger: TigerGeoids = {
      county: empty,
      place: empty,
      cousub: empty,
      concity: new Set(['9952004']),
      unsd: empty,
      elsd: empty,
      scsd: empty,
    };
    const result = joinUnits([unit('990002'), unit('990001')], tiger, new Map());
    expect(result.joins.get('990001')).toEqual({ layer: 'concity', geoid: '9952004' });
    expect(result.owners.get('concity:9952004')).toBe('990001');
    expect(result.shared).toEqual(['990002']);
  });

  it('a corrected place code joins, and one TIGER does not have is refused', () => {
    const empty = new Set<string>();
    const tiger: TigerGeoids = {
      county: empty,
      place: new Set(['9971550']),
      cousub: empty,
      concity: empty,
      unsd: empty,
      elsd: empty,
      scsd: empty,
    };
    const city = (pid6: string, place: string): JoinUnit => ({
      pid6,
      tab: 'General Purpose',
      kind: 'city',
      fips_state: '99',
      fips_county: '003',
      fips_place: place,
    });
    const units = [city('990001', '71550'), city('990002', '17000')];
    const result = joinUnits(units, tiger, new Map());
    const overrides = [
      { pid6: '990001', fips_place: '71550' },
      { pid6: '990002', fips_place: '17000' },
      { pid6: '990003', fips_place: '12345' },
      { pid6: '990004' },
    ];
    expect(result.joins.get('990001')).toEqual({ layer: 'place', geoid: '9971550' });
    expect(refusedPlaceOverrides(units, overrides, result)).toEqual(['990002']);
  });

  it('a New England city draws its county subdivision too, by codes only', () => {
    const unit = (
      pid6: string,
      kind: JoinUnit['kind'],
      st: string,
      county: string,
      place: string,
    ): JoinUnit => ({
      pid6,
      tab: 'General Purpose',
      kind,
      fips_state: st,
      fips_county: county,
      fips_place: place,
    });
    const empty = new Set<string>();
    const tiger: TigerGeoids = {
      county: new Set(['25003', '25015', '34001']),
      place: new Set(['2553960', '2519370', '2507000', '3402080']),
      // Pittsfield and Boston are county subdivisions with their place codes; Easthampton's county
      // subdivision code (19365) is not its place code (19370); Lenox is a town.
      cousub: new Set(['2500353960', '2501519365', '2502507000', '2500335285', '3400102080']),
      concity: empty,
      unsd: empty,
      elsd: empty,
      scsd: empty,
    };
    const units = [
      unit('990001', 'city', '25', '003', '53960'), // Pittsfield
      unit('990002', 'city', '25', '015', '19370'), // Easthampton
      unit('990003', 'township', '25', '003', '35285'), // Lenox
      unit('990004', 'city', '25', '003', '35285'), // a city naming the town's code
      unit('990005', 'city', '34', '001', '02080'), // a state with no city county subdivisions
      unit('990007', 'city', '25', '025', '07000'), // Boston
      unit('990006', 'city', '25', '025', '07000'), // a second unit naming Boston's code
    ];
    const result = joinUnits(units, tiger, new Map());
    // The city's own join stays PLACE.
    expect(result.joins.get('990001')).toEqual({ layer: 'place', geoid: '2553960' });
    expect(result.joins.get('990003')).toEqual({ layer: 'cousub', geoid: '2500335285' });
    expect([...cityCousubs(units, tiger, result)]).toEqual([
      ['990001', { layer: 'cousub', geoid: '2500353960' }],
      ['990006', { layer: 'cousub', geoid: '2502507000' }],
    ]);
  });

  it('draws only unowned Connecticut towns from the subdivision layer', () => {
    const cousubs = new Set([
      '0911037070', // Hartford town, distinct from the city PLACE code 37000
      '0915061030', // Pomfret, no joined listing unit
      '0911004300', // Berlin, already joined
      '0912000000', // subdivisions not defined
      '0937000', // a PLACE key
      '2502507000', // another state
    ]);
    const owners = new Map([
      ['place:0937000', '990001'],
      ['cousub:0911004300', '990002'],
    ]);
    expect(unjoinedConnecticutTowns('CT', cousubs, owners)).toEqual([
      { layer: 'cousub', geoid: '0911037070' },
      { layer: 'cousub', geoid: '0915061030' },
    ]);
    expect(unjoinedConnecticutTowns('MA', cousubs, owners)).toEqual([]);
    expect(unjoinedConnecticutTowns('NH', cousubs, owners)).toEqual([]);
  });

  it('supplements unjoined Kansas civil townships from TIGER COUSUB while excluding cities and undefined subdivisions', () => {
    const cousubs = [
      { geoid: '2010504550', namelsad: 'Battle Creek township' },
      { geoid: '2011511625', namelsad: 'Center township' },
      { geoid: '2012969925', namelsad: 'Taloga township' },
      { geoid: '2014942875', namelsad: 'Louisville township' },
      { geoid: '2009153775', namelsad: 'Overland Park city' },
      { geoid: '2017700000', namelsad: 'County subdivisions not defined' },
      { geoid: '1910900001', namelsad: 'Algona township' },
    ];
    const owners = new Map([['cousub:2014942875', '127001']]);

    expect(kansasTownshipCousubs('KS', cousubs, owners)).toEqual([
      { geoid: '2010504550', namelsad: 'Battle Creek township' },
      { geoid: '2011511625', namelsad: 'Center township' },
      { geoid: '2012969925', namelsad: 'Taloga township' },
    ]);
    expect(kansasTownshipCousubs('IA', cousubs, owners)).toEqual([]);
    expect(iowaTownshipCousubs('IA', cousubs, owners)).toEqual([
      { geoid: '1910900001', namelsad: 'Algona township' },
    ]);
  });

  it('an override fips_place replaces the listing code', () => {
    const row = {
      pid6: '990001',
      unit_name: 'CITY OF EXAMPLE',
      web_address: null,
      fips_place: '17000',
    } as unknown as Parameters<typeof applyUnitOverrides>[0][number];
    const [out] = applyUnitOverrides([row], [{ pid6: '990001', fips_place: '71550', reason: 'r' }]);
    expect(out?.fips_place).toBe('71550');
    expect(out?.unit_name).toBe('CITY OF EXAMPLE');
  });

  it('applies SC unit overrides: closes five dissolved school units, keeps Barnwell (182724) active, moves 185785 to Maine, and adds Clarendon', async () => {
    const baseRow = (
      pid6: string,
      unitName: string,
      tab: ParsedListingRow['tab'] = 'School District',
      fipsState = '45',
    ): ParsedListingRow => ({
      tab,
      pid6,
      unit_name: unitName,
      unit_type: null,
      title: null,
      city: null,
      state: fipsState === '45' ? 'SC' : 'ME',
      zip: null,
      web_address: null,
      political_code_description: null,
      population: null,
      population_source_year: null,
      fips_state: fipsState,
      fips_county: '027',
      fips_place: null,
      county_area_name: null,
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: tab === 'School District' ? '03 - ELEMENTARY AND SECONDARY' : null,
      parent_pid6: null,
      parent_unit_name: null,
    });

    const inputRows: ParsedListingRow[] = [
      baseRow('182731', 'CLARENDON SCHOOL DISTRICT 1'),
      baseRow('187473', 'CLARENDON SCHOOL DISTRICT 2'),
      baseRow('118586', 'CLARENDON SCHOOL DISTRICT 3'),
      baseRow('112947', 'BARNWELL SCHOOL DISTRICT 19'),
      baseRow('182725', 'BARNWELL SCHOOL DISTRICT 29'),
      baseRow('182724', 'BARNWELL COUNTY SCHOOL DISTRICT'),
      baseRow('185785', 'SOUTH FREEPORT WATER DISTRICT', 'Special District', '45'),
    ];
    const overrides = await loadUnitOverrides();
    const out = applyUnitOverrides(inputRows, overrides);
    const scRows = out.filter((r) => r.fips_state === '45');
    const meRows = out.filter((r) => r.fips_state === '23');

    // Five dissolved units are dropped; Barnwell (182724) stays active; Clarendon (994527) is added.
    const scSchoolRows = scRows.filter((r) => r.tab === 'School District');
    expect(scSchoolRows.map((r) => [r.pid6, r.unit_name, r.active])).toEqual([
      ['182724', 'BARNWELL COUNTY SCHOOL DISTRICT', true],
      ['994527', 'Clarendon County School District', true],
    ]);
    // Watershed conservation districts added under S.C. Code § 48-11-100 appear as active special districts.
    const scWatershedRows = scRows.filter(
      (r) =>
        r.tab === 'Special District' && r.unit_name.includes('Watershed Conservation District'),
    );
    expect(scWatershedRows).toHaveLength(28);
    expect(scWatershedRows.every((r) => r.active)).toBe(true);
    // South Freeport Water District (185785) moved out of SC into Maine (FIPS 23).
    expect(meRows.map((r) => [r.pid6, r.state, r.fips_state])).toEqual([['185785', 'ME', '23']]);
  });

  it('applies dated Indiana township dissolutions and mergers on their effective dates', async () => {
    const overrides = await loadUnitOverrides();
    const mk = (pid6: string, unit_name: string) =>
      ({
        pid6,
        state: 'IN',
        unit_name,
        web_address: null,
        fips_place: '00000',
      }) as unknown as Parameters<typeof applyUnitOverrides>[0][number];
    const townships = [
      mk('164024', 'TOWNSHIP OF RICHLAND'), // Monroe County -> ends 2027-01-01 (Ellettsville)
      mk('225541', 'TOWNSHIP OF DEER CREEK'), // Carroll County -> Tri-Township 2026-01-01
      mk('163753', 'TOWNSHIP OF MADISON'), // Carroll County -> merged into 225541
      mk('126115', 'TOWNSHIP OF TIPPECANOE'), // Carroll County -> merged into 225541
      mk('163949', 'TOWNSHIP OF FRANKLIN'), // Johnson County -> Franklin Union Needham 2022-01-01
      mk('163951', 'TOWNSHIP OF NEEDHAM'), // Johnson County -> merged into 163949
      mk('163952', 'TOWNSHIP OF UNION'), // Johnson County -> merged into 163949
      mk('163950', 'TOWNSHIP OF HENSLEY'), // Johnson County -> Southern Johnson 2026-01-01
      mk('103959', 'TOWNSHIP OF NINEVEH'), // Johnson County -> merged into 163950
    ];

    // On December 31, 2026: Richland Township still exists; Carroll and Johnson mergers are active.
    const onDec31 = applyUnitOverrides(townships, overrides, '2026-12-31').filter(
      (r) => r.state === 'IN',
    );
    expect(onDec31.map((r) => [r.pid6, r.unit_name])).toEqual([
      ['164024', 'TOWNSHIP OF RICHLAND'],
      ['225541', 'Tri-Township'],
      ['163949', 'Franklin Union Needham Township'],
      ['163950', 'Southern Johnson Township'],
    ]);

    // On January 1, 2027: Richland Township ceases to exist; 9 listed units become 3 merged units.
    const onJan1 = applyUnitOverrides(townships, overrides, '2027-01-01').filter(
      (r) => r.state === 'IN',
    );
    expect(onJan1.map((r) => [r.pid6, r.unit_name])).toEqual([
      ['225541', 'Tri-Township'],
      ['163949', 'Franklin Union Needham Township'],
      ['163950', 'Southern Johnson Township'],
    ]);

    const richland = overrides.find((o) => o.pid6 === '164024');
    if (richland === undefined) throw new Error('missing Richland Township override');
    expect(richland.ended_on).toBe('2027-01-01');
    expect(richland.successor_pid6).toBe('163619');
    expect(isUnitEndedOn(richland, '2026-12-31')).toBe(false);
    expect(isUnitEndedOn(richland, '2027-01-01')).toBe(true);

    const triTownship = overrides.find((o) => o.pid6 === '225541');
    if (triTownship === undefined) throw new Error('missing Tri-Township override');
    expect(isUnitOverrideActive(triTownship, '2025-12-31')).toBe(false);
    expect(isUnitOverrideActive(triTownship, '2026-01-01')).toBe(true);
  });

  it('applies CA school county overrides, excludes duplicate Waller-Harris 200, ties 247126 to both counties, and adds Willimantic Taxing District', async () => {
    const overrides = await loadUnitOverrides();
    const base = (
      pid6: string,
      state: string,
      fips_state: string,
      fips_county: string,
      tab: ParsedListingRow['tab'],
      unit_name: string,
    ): ParsedListingRow => ({
      pid6,
      tab,
      unit_name,
      unit_type: null,
      state,
      fips_state,
      fips_county,
      fips_place: '00000',
      county_area_name: null,
      title: null,
      city: null,
      zip: null,
      web_address: null,
      political_code_description: null,
      population: null,
      population_source_year: null,
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: tab === 'School District' ? '01 - ELEMENTARY' : null,
      parent_pid6: null,
      parent_unit_name: null,
    });

    const out = applyUnitOverrides(
      [
        base('202995', 'CA', '06', '', 'School District', 'JEFFERSON ELEMENTARY SCHOOL DISTRICT'),
        base('210080', 'CA', '06', '', 'School District', 'JEFFERSON ELEMENTARY SCHOOL DISTRICT'),
        base(
          '178190',
          'CA',
          '06',
          '',
          'School District',
          'PACIFIC UNION ELEMENTARY SCHOOL DISTRICT',
        ),
        base(
          '202947',
          'CA',
          '06',
          '',
          'School District',
          'PACIFIC UNION ELEMENTARY SCHOOL DISTRICT',
        ),
        base('247063', 'TX', '48', '201', 'Special District', 'WALLER-HARRIS ESD 200'),
        base('247126', 'TX', '48', '473', 'Special District', 'WALLER-HARRIS ESD 200'),
      ],
      overrides,
    );

    const byPid = new Map(out.map((r) => [r.pid6, r]));
    expect(byPid.get('202995')?.fips_county).toBe('077');
    expect(byPid.get('210080')?.fips_county).toBe('081');
    expect(byPid.get('178190')?.fips_county).toBe('019');
    expect(byPid.get('202947')?.fips_county).toBe('023');
    expect(byPid.has('247063')).toBe(false);
    expect(byPid.get('247126')?.fips_county).toBe('473');
    expect(byPid.get('990901')).toMatchObject({
      state: 'CT',
      fips_state: '09',
      fips_county: '015',
      unit_name: 'Willimantic Taxing District',
      tab: 'Special District',
    });

    const wallerHarrisOverride = overrides.find((o) => o.pid6 === '247126');
    expect(wallerHarrisOverride?.extra_fips_counties).toEqual(['201']);
    const fallbacks = fallbackRows({
      key: 'census:247126',
      jurisdictionKey: 'census:247126',
      name: 'Waller-Harris Emergency Services District 200',
      level: 'special',
      quality: 'county_approx',
      via: 'county:48473',
      extraVias: (wallerHarrisOverride?.extra_fips_counties ?? []).map((c) => `county:48${c}`),
    });
    expect(fallbacks.map((r) => [r.district_key, r.via_district_key])).toEqual([
      ['census:247126', 'county:48473'],
      ['census:247126', 'county:48201'],
    ]);
  });

  it('marks Tuxedo (NY) and the 14 proven Kansas townships active while leaving unproven inactive townships closed', async () => {
    const overrides = await loadUnitOverrides();
    const ksProvenPid6s = [
      '104775',
      '164930',
      '127056',
      '165142',
      '165477',
      '165479',
      '165480',
      '190281',
      '225574',
      '165488',
      '104959',
      '127174',
      '165716',
      '185532',
    ];
    const mk = (pid6: string, state: string, unit_name: string) =>
      ({
        pid6,
        state,
        unit_name,
        web_address: null,
        fips_place: '00000',
        active: false,
      }) as unknown as Parameters<typeof applyUnitOverrides>[0][number];
    const rows = [
      mk('170934', 'NY', 'TOWN OF TUXEDO'),
      ...ksProvenPid6s.map((pid6) => mk(pid6, 'KS', `TOWNSHIP ${pid6}`)),
      mk('164918', 'KS', 'INDIAN CREEK TOWNSHIP'),
      mk('104844', 'KS', 'SMOKY HILL TOWNSHIP'),
      // Unproven inactive Kansas township with no 2024 ballot contests: must stay closed.
      mk('165593', 'KS', 'BEAVER TOWNSHIP'),
    ];
    const out = applyUnitOverrides(rows, overrides, '2026-12-28');
    const byPid = new Map(out.map((r) => [r.pid6, r.active]));
    expect(byPid.get('170934')).toBe(true);
    for (const pid6 of ksProvenPid6s) {
      expect(byPid.get(pid6), pid6).toBe(true);
    }
    expect(byPid.get('164918')).toBe(true);
    expect(byPid.get('104844')).toBe(true);
    expect(byPid.get('165593')).toBe(false);

    // Added Kansas voting townships absent from Census carry unit_type '3 - TOWNSHIP'.
    const addedKs = out.find((r) => r.pid6 === '992001');
    expect(addedKs?.active).toBe(true);
    expect(addedKs?.unit_type).toBe('3 - TOWNSHIP');
    expect(addedKs ? unitKind(addedKs) : null).toBe('township');
  });

  it('adds the five proven SD townships, transitions Northern (MN) from township to city on 2026-11-23, and excludes unorganized Odessa (ND)', async () => {
    const overrides = await loadUnitOverrides();
    const mk = (
      pid6: string,
      state: string,
      unit_name: string,
      unit_type: string,
      fips_state: string,
    ): ParsedListingRow => ({
      tab: 'General Purpose',
      pid6,
      unit_name,
      unit_type,
      title: null,
      city: null,
      state,
      zip: null,
      web_address: null,
      political_code_description: null,
      population: null,
      population_source_year: null,
      fips_state,
      fips_county: '007',
      fips_place: '00000',
      county_area_name: null,
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: null,
      parent_pid6: null,
      parent_unit_name: null,
    });

    const baseRows: ParsedListingRow[] = [
      mk('208526', 'MN', 'TOWNSHIP OF NORTHERN', '3 - TOWNSHIP', '27'),
      mk('171797', 'ND', 'TOWNSHIP OF ODESSA', '3 - TOWNSHIP', '38'),
    ];

    const beforeIncorporation = applyUnitOverrides(baseRows, overrides, '2026-11-22');
    expect(beforeIncorporation.some((r) => r.pid6 === '208526')).toBe(true);
    expect(beforeIncorporation.some((r) => r.pid6 === '992707')).toBe(false);
    expect(beforeIncorporation.some((r) => r.pid6 === '171797')).toBe(false);

    const afterIncorporation = applyUnitOverrides(baseRows, overrides, '2026-11-23');
    expect(afterIncorporation.some((r) => r.pid6 === '208526')).toBe(false);
    const northernCity = afterIncorporation.find((r) => r.pid6 === '992707');
    expect(northernCity?.unit_name).toBe('Northern city');
    expect(northernCity?.fips_place).toBeNull();
    expect(northernCity ? unitKind(northernCity) : null).toBe('city');

    // Newly incorporated Northern city omits fips_place until TIGER adds it, so it is never
    // refused by refusedPlaceOverrides.
    const empty = new Set<string>();
    const mnTiger: TigerGeoids = {
      county: new Set(['27007']),
      place: empty,
      cousub: empty,
      concity: empty,
      unsd: empty,
      elsd: empty,
      scsd: empty,
    };
    const mnJoined = joinUnits(
      northernCity ? [{ ...northernCity, kind: 'city', excludeFromJoinRate: true }] : [],
      mnTiger,
      new Map(),
    );
    expect(refusedPlaceOverrides(northernCity ? [northernCity] : [], overrides, mnJoined)).toEqual(
      [],
    );
    expect(mnJoined.counts.city).toEqual({ units: 0, matched: 0 });

    const addedSd = afterIncorporation
      .filter((r) => r.fips_state === '46')
      .map((r) => [r.pid6, r.unit_name, r.county_area_name, unitKind(r)]);
    expect(addedSd).toEqual([
      ['994601', 'Fairview Township', 'Hand', 'township'],
      ['994602', 'Howell Township', 'Hand', 'township'],
      ['994603', 'Ree Heights Township', 'Hand', 'township'],
      ['994604', 'Spring Township', 'Hand', 'township'],
      ['994605', 'Prospect Township', 'Mellette', 'township'],
    ]);
  });

  it('excludes added override townships/cities without fips_place from join_rate while strictly gating Census-listed units', () => {
    const empty = new Set<string>();
    const tiger: TigerGeoids = {
      county: empty,
      place: empty,
      cousub: new Set(['2000100001', '2000100002']),
      concity: empty,
      unsd: empty,
      elsd: empty,
      scsd: empty,
    };
    const listedTownships: JoinUnit[] = [
      {
        pid6: '100001',
        tab: 'General Purpose',
        kind: 'township',
        fips_state: '20',
        fips_county: '001',
        fips_place: '00001',
      },
      {
        pid6: '100002',
        tab: 'General Purpose',
        kind: 'township',
        fips_state: '20',
        fips_county: '001',
        fips_place: '00002',
      },
    ];
    const addedWithoutPlace: JoinUnit[] = [
      {
        pid6: '992001',
        tab: 'General Purpose',
        kind: 'township',
        fips_state: '20',
        fips_county: '019',
        fips_place: null,
        excludeFromJoinRate: true,
      },
      {
        pid6: '992002',
        tab: 'General Purpose',
        kind: 'township',
        fips_state: '20',
        fips_county: '019',
        fips_place: null,
        excludeFromJoinRate: true,
      },
    ];
    const joinedOk = joinUnits([...listedTownships, ...addedWithoutPlace], tiger, new Map());
    expect(joinedOk.counts.township).toEqual({ units: 2, matched: 2 });
    expect(joinRateCheck(joinedOk).joinRate.passed).toBe(true);

    // An unmatched Census-listed township is still counted and fails join_rate.
    const unmatchedListed: JoinUnit = {
      pid6: '100003',
      tab: 'General Purpose',
      kind: 'township',
      fips_state: '20',
      fips_county: '001',
      fips_place: '99999',
    };
    const joinedBad = joinUnits(
      [...listedTownships, unmatchedListed, ...addedWithoutPlace],
      tiger,
      new Map(),
    );
    expect(joinedBad.counts.township).toEqual({ units: 3, matched: 2 });
    expect(joinRateCheck(joinedBad).joinRate.passed).toBe(false);
  });
});
