import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../testing/saved-sample.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import {
  PA_ELECTION_BOARD_VACANCY_NOTE,
  attachCensusVtdShapes,
  buildPaPrecinctDistricts,
  checkPaPrecinctContinuity,
  namesAgreeForVtd,
  normalizePaPrecinctNameForVtdMatch,
  paCountyGeoidFromCode,
  paVtdGeoid20,
  padPaCountyFips,
  padPaVtdCode,
  parsePaPrecinctText,
  stripDistrictSuffix,
} from './pa-precincts.ts';

const SAMPLE_PATH = join(
  repoRoot(),
  'pipeline',
  'sources',
  '__fixtures__',
  'pa-precincts',
  'vr-2026-primary-sample.txt',
);

const HASH_EXACT = 'a'.repeat(64);
const HASH_COUNTY = 'b'.repeat(64);

function censusVtd(geoid20: string, name20: string) {
  return BDistrictSchema.parse({
    source_key: `tiger:vtd:${geoid20}`,
    jurisdiction_key: 'state:PA',
    name: `Precinct ${name20} (2020 map)`,
    level: 'special',
    geometry_quality: 'exact',
    geom_hash: HASH_EXACT,
    population: null,
    population_18: null,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
}

describe('Pennsylvania precinct inventory', () => {
  it('pads county FIPS and six-character voting district codes including Montgomery short codes', () => {
    expect(paCountyGeoidFromCode(1)).toBe('42001');
    expect(paCountyGeoidFromCode(2)).toBe('42003');
    expect(paCountyGeoidFromCode(46)).toBe('42091');
    expect(paCountyGeoidFromCode(51)).toBe('42101');
    expect(paCountyGeoidFromCode(67)).toBe('42133');
    expect(paCountyGeoidFromCode(0)).toBeNull();
    expect(paCountyGeoidFromCode(68)).toBeNull();

    expect(padPaCountyFips('11')).toBe('011');
    expect(padPaCountyFips('79')).toBe('079');
    expect(padPaCountyFips('91')).toBe('091');
    expect(padPaCountyFips('001')).toBe('001');
    expect(padPaCountyFips('002')).toBeNull();

    expect(padPaVtdCode('91')).toBe('000091');
    expect(padPaVtdCode('936')).toBe('000936');
    expect(padPaVtdCode('1413')).toBe('001413');
    expect(padPaVtdCode('F750')).toBe('00F750');
    expect(padPaVtdCode('0')).toBeNull();
    expect(padPaVtdCode('0000')).toBeNull();
    expect(padPaVtdCode('')).toBeNull();

    expect(paVtdGeoid20('42091', '91')).toBe('42091000091');
    expect(paVtdGeoid20('42091', '936')).toBe('42091000936');
    expect(paVtdGeoid20('42003', 'F750')).toBe('4200300F750');
    expect(paVtdGeoid20('42133', '1413')).toBe('42133001413');
    expect(paVtdGeoid20('42011', '0')).toBeNull();
  });

  it('strips congressional, legislative, and school-district split suffixes while keeping non-district parentheticals', () => {
    expect(stripDistrictSuffix('JACKSON P 1 (USC 10)')).toBe('JACKSON P 1');
    expect(stripDistrictSuffix('SWISSVALE D 2 (USC 12)')).toBe('SWISSVALE D 2');
    expect(stripDistrictSuffix('PHOENIXVILLE W MIDDLE P 1 (STH 157)')).toBe(
      'PHOENIXVILLE W MIDDLE P 1',
    );
    expect(stripDistrictSuffix('HALFMOON P Proper (Cong 12)')).toBe('HALFMOON P Proper');
    expect(stripDistrictSuffix('UPPER MAHANOY (Congr. 9)')).toBe('UPPER MAHANOY');
    expect(stripDistrictSuffix('UNITY X PLEASANT UNITY (cong. 13)')).toBe('UNITY X PLEASANT UNITY');
    expect(stripDistrictSuffix('HILLTOWN X FAIRHILL 2 School District 1')).toBe(
      'HILLTOWN X FAIRHILL 2',
    );
    expect(stripDistrictSuffix('STATE COLLEGE X Penn State University (HUB)')).toBe(
      'STATE COLLEGE X Penn State University (HUB)',
    );
  });

  it('collapses real PA DOS precinct data, pads short codes, keeps municipality types separate, and disambiguates duplicate VTD codes', async () => {
    const { bytes } = await readSavedSample(SAMPLE_PATH);
    const parsed = parsePaPrecinctText(new TextDecoder().decode(bytes));
    expect(parsed.kind).toBe('vr');
    expect(parsed.rawRowCount).toBe(33);
    // 9 split pairs collapse into single precinct units: 33 - 9 = 24.
    expect(parsed.precincts).toHaveLength(24);

    const byKey = new Map(parsed.precincts.map((p) => [p.districtKey, p]));

    // York W 4 P 1 -> Census VTD 42133001413.
    expect(byKey.get('precinct:PA:42133:001413')).toMatchObject({
      countyGeoid: '42133',
      countyName: 'York',
      precinctCode: '1413',
      name: 'YORK W 4 P 1',
      vtdGeoid20: '42133001413',
      vtdCodeShared: false,
      splitCount: 1,
    });

    // District-suffix splits collapsed into one precinct unit.
    expect(byKey.get('precinct:PA:42133:000420')).toMatchObject({
      name: 'JACKSON P 1',
      precinctCode: '415',
      precinctCodes: ['415', '420'],
      splitCount: 2,
    });
    expect(byKey.get('precinct:PA:42003:00F750')).toMatchObject({
      name: 'SWISSVALE D 2',
      precinctCodes: ['11760', '11761'],
      vtdGeoid20: '4200300F750',
      splitCount: 2,
    });
    expect(byKey.get('precinct:PA:42017:001200')).toMatchObject({
      name: 'HILLTOWN X FAIRHILL 2',
      precinctCodes: ['1200', '1205'],
      splitCount: 2,
    });
    expect(byKey.get('precinct:PA:42027:000610')).toMatchObject({
      name: 'STATE COLLEGE X Penn State University (HUB)',
      splitCount: 1,
    });

    // Montgomery County 2-digit FIPS (91 -> 42091) and short VTD codes (728 -> 000728, 936 -> 000936).
    expect(byKey.get('precinct:PA:42091:000728')).toMatchObject({
      countyGeoid: '42091',
      name: 'COLLEGEVILLE D 2',
      vtdGeoid20: '42091000728',
    });
    expect(byKey.get('precinct:PA:42091:000936')).toMatchObject({
      countyGeoid: '42091',
      name: 'FRANCONIA P 8',
      vtdGeoid20: '42091000936',
    });
    expect(byKey.get('precinct:PA:42091:001135')).toMatchObject({
      countyGeoid: '42091',
      name: 'HORSHAM X 4 X 1',
      splitCount: 2,
    });

    // Whitehall 11 uses VTD code 1460, never precinct code 1450.
    expect(byKey.get('precinct:PA:42077:001460')).toMatchObject({
      precinctCode: '1450',
      vtdCodePadded: '001460',
      vtdGeoid20: '42077001460',
      name: 'WHITEHALL D 11',
    });

    // Baldwin Township (4) and Baldwin Borough (6) remain distinct precincts.
    expect(byKey.get('precinct:PA:42003:000130')).toMatchObject({
      municipalityTypeCode: '4',
      name: 'BALDWIN D 1 (Township)',
    });
    expect(byKey.get('precinct:PA:42003:000151')).toMatchObject({
      municipalityTypeCode: '6',
      name: 'BALDWIN D 1 (Borough)',
    });

    // Shared VTD code 0100 in Adams (Conewago X 2 and X 3): both preserved deterministically.
    expect(byKey.get('precinct:PA:42001:000100-p100')).toMatchObject({
      name: 'CONEWAGO X 2',
      vtdGeoid20: '42001000100',
      vtdCodeShared: true,
    });
    expect(byKey.get('precinct:PA:42001:000100-p105')).toMatchObject({
      name: 'CONEWAGO X 3',
      vtdGeoid20: '42001000100',
      vtdCodeShared: true,
    });

    // Post-2020 precincts with VTD=0 get deterministic p<precinctCode> keys and null vtdGeoid20.
    expect(byKey.get('precinct:PA:42011:p25')).toMatchObject({
      name: 'ALSACE P 2',
      vtdGeoid20: null,
      vtdCodeShared: false,
    });
    expect(byKey.get('precinct:PA:42101:p1150')).toMatchObject({
      name: 'PHILADELPHIA W 5 P 30',
      vtdGeoid20: null,
    });
  });

  it('attaches 2020 Census VTD shapes only where code is unique and name agrees', async () => {
    expect(normalizePaPrecinctNameForVtdMatch('YORK W 4 P 1')).toBe('YORK WARD 4 PRECINCT 1');
    expect(namesAgreeForVtd('YORK W 4 P 1', 'YORK WARD 04 PRECINCT 01')).toBe(true);
    expect(namesAgreeForVtd('PHILADELPHIA W 1 P 1', 'PHILADELPHIA WARD 01 PRECINCT 01')).toBe(true);
    expect(namesAgreeForVtd('PITTSBURGH W 15 D 9', 'PITTSBURGH WARD 15 DISTRICT 09')).toBe(true);
    expect(namesAgreeForVtd('BANGOR X North', 'BANGOR WARD 01')).toBe(false);
    expect(namesAgreeForVtd('CHADDS FORD D SOUTHEAST', 'CHADDS FORD D SOUTHWEST')).toBe(false);
    expect(namesAgreeForVtd('CONNELLSVILLE W 4', 'CONNELLSVILLE W 3')).toBe(false);

    const { bytes } = await readSavedSample(SAMPLE_PATH);
    const { precincts } = parsePaPrecinctText(new TextDecoder().decode(bytes));
    const censusVtds = [
      censusVtd('42133001413', 'YORK WARD 04 PRECINCT 01'),
      censusVtd('42101000101', 'PHILADELPHIA WARD 01 PRECINCT 01'),
      censusVtd('4200300A000', 'PITTSBURGH WARD 15 DISTRICT 09'),
      // Reused Northampton code: 2020 map calls it BANGOR WARD 01, 2026 calls it BANGOR X North.
      censusVtd('42095000020', 'BANGOR WARD 01'),
      // Shared Adams VTD 0100: even though CONEWAGO X 2 matches by name, VTD is shared with X 3!
      censusVtd('42001000100', 'CONEWAGO 02'),
    ];
    const matched = attachCensusVtdShapes(precincts, censusVtds);
    const byKey = new Map(matched.map((m) => [m.districtKey, m]));

    expect(byKey.get('precinct:PA:42133:001413')).toMatchObject({
      shapeVtdKey: 'tiger:vtd:42133001413',
      shapeGeomHash: HASH_EXACT,
      shapeReason: 'agreed',
    });
    expect(byKey.get('precinct:PA:42101:000101')).toMatchObject({
      shapeVtdKey: 'tiger:vtd:42101000101',
      shapeReason: 'agreed',
    });
    expect(byKey.get('precinct:PA:42003:00A000')).toMatchObject({
      shapeVtdKey: 'tiger:vtd:4200300A000',
      shapeReason: 'agreed',
    });
    // Reused code with mismatched name -> shape stays null!
    expect(byKey.get('precinct:PA:42095:000020')).toMatchObject({
      shapeVtdKey: null,
      shapeGeomHash: null,
      shapeReason: 'name_mismatch',
    });
    // Shared VTD code -> shape stays null for BOTH precincts!
    expect(byKey.get('precinct:PA:42001:000100-p100')).toMatchObject({
      shapeVtdKey: null,
      shapeReason: 'shared_vtd_code',
    });
    expect(byKey.get('precinct:PA:42001:000100-p105')).toMatchObject({
      shapeVtdKey: null,
      shapeReason: 'shared_vtd_code',
    });
    // Zero VTD -> shape stays null!
    expect(byKey.get('precinct:PA:42011:p25')).toMatchObject({
      shapeVtdKey: null,
      shapeReason: 'no_vtd_code',
    });

    const countyGeometry = new Map(
      [...new Set(precincts.map((p) => p.countyGeoid))].map((g) => [
        `tiger:county:${g}`,
        { geom_hash: HASH_COUNTY },
      ]),
    );
    const built = buildPaPrecinctDistricts(matched, countyGeometry, 2026);
    expect(built.districts).toHaveLength(24);
    expect(built.districts.filter((d) => d.geometry_quality === 'exact')).toHaveLength(3);
    expect(built.districts.filter((d) => d.geometry_quality === 'county_approx')).toHaveLength(21);
    expect(built.fallbacks).toHaveLength(21);
    expect(PA_ELECTION_BOARD_VACANCY_NOTE).toContain('court of common pleas');
  });

  it('parses 37-column bulk precinct election returns and deduplicates across candidates', () => {
    const erRow = (
      precinctCode: string,
      muniName: string,
      b1c: string,
      b1n: string,
      vtd: string,
      candidate: string,
    ) =>
      [
        '"2026"',
        '"P"',
        '67',
        precinctCode,
        '2',
        '0',
        '1',
        '1',
        '"GOV"',
        '"DEM"',
        '2026C0403',
        `"${candidate}"`,
        '"JOSHUA"',
        '"D"',
        '""',
        '34',
        '0',
        '0',
        '10',
        '28',
        '95',
        '4',
        `"${muniName}"`,
        `"${b1c}"`,
        `"${b1n}"`,
        '""',
        '""',
        '0',
        '100',
        '133',
        vtd,
        '""',
        '""',
        '0',
        '10',
        '28',
        '95',
      ].join(',');

    const csv = [
      erRow('415', 'JACKSON P 1 (USC 10)', 'P', '1 (USC 10)', '0420', 'SHAPIRO'),
      erRow('415', 'JACKSON P 1 (USC 10)', 'P', '1 (USC 10)', '0420', 'GARRITY'),
      erRow('420', 'JACKSON P 1 (USC 11)', 'P', '1 (USC 11)', '0420', 'SHAPIRO'),
    ].join('\n');

    const parsed = parsePaPrecinctText(csv);
    expect(parsed.kind).toBe('er');
    expect(parsed.rawRowCount).toBe(2);
    expect(parsed.precincts).toHaveLength(1);
    expect(parsed.precincts[0]).toMatchObject({
      districtKey: 'precinct:PA:42133:000420',
      name: 'JACKSON P 1',
      splitCount: 2,
    });
  });

  it('alarms on county shrinkage over 5% and detects reused codes with renamed precincts', async () => {
    const { bytes } = await readSavedSample(SAMPLE_PATH);
    const { precincts } = parsePaPrecinctText(new TextDecoder().decode(bytes));
    const shrunk = precincts.filter((p) => p.districtKey !== 'precinct:PA:42003:00A000');
    const renamed = precincts.map((p) =>
      p.districtKey === 'precinct:PA:42095:000020' ? { ...p, name: 'BANGOR W 1' } : p,
    );

    const dropReport = checkPaPrecinctContinuity(precincts, shrunk);
    expect(dropReport.ok).toBe(false);
    expect(dropReport.shrunkCounties).toHaveLength(1);
    expect(dropReport.shrunkCounties[0]).toMatchObject({
      countyGeoid: '42003',
      previous: 4,
      current: 3,
    });

    const renameReport = checkPaPrecinctContinuity(renamed, precincts);
    expect(renameReport.ok).toBe(true);
    expect(renameReport.renamedCodes).toEqual([
      {
        countyGeoid: '42095',
        precinctCode: '20',
        previousName: 'BANGOR W 1',
        currentName: 'BANGOR X North',
      },
    ]);
  });
});
