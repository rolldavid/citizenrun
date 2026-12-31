import { describe, expect, it } from 'vitest';
import {
  NY_BLOCKED_STATE_CODE_CONTROLS,
  crosswalkNyTaxTable,
  diffNyTaxTableEditions,
  normalizeNyTaxDistrictKey,
  parseNySpecialDistrictTaxCsv,
  resolveNyCountyFips,
} from './ny-tax-crosswalk.ts';
import type { NyTaxRow } from './ny-tax-crosswalk.ts';

function makeSyntheticRow(overrides: Partial<NyTaxRow> & { readonly tableRow: number }): NyTaxRow {
  const county = overrides.county ?? 'Albany';
  const fips = overrides.fips ?? resolveNyCountyFips(county);
  const district = overrides.district ?? `District ${String(overrides.tableRow)} Fire District`;
  return {
    taxYear: overrides.taxYear ?? 2027,
    tableRow: overrides.tableRow,
    county,
    fips,
    district,
    normalizedKey: normalizeNyTaxDistrictKey(fips, district),
    familyHint: overrides.familyHint ?? 'fire',
    taxStatus: overrides.taxStatus ?? 'listed factor',
    rows2025: overrides.rows2025 !== undefined ? overrides.rows2025 : String(overrides.tableRow),
    rows2026: overrides.rows2026 !== undefined ? overrides.rows2026 : String(overrides.tableRow),
    appCandidates: overrides.appCandidates ?? [],
    p5Candidates: overrides.p5Candidates ?? [],
    existingReviewFlags: overrides.existingReviewFlags ?? [],
  };
}

describe('NY annual special-district tax crosswalk (CR-64)', () => {
  it('reproduces 1,626 annual rows, 826 direct candidate keys, and 793 clean keys without pilot flags while preserving check values and St. Lawrence 36089', () => {
    const counties = Object.keys({
      Albany: 1,
      Allegany: 1,
      Broome: 1,
      Cattaraugus: 1,
      Cayuga: 1,
      Chautauqua: 1,
      Chemung: 1,
      Chenango: 1,
      Clinton: 1,
      Columbia: 1,
      Cortland: 1,
      Delaware: 1,
      Dutchess: 1,
      Erie: 1,
      Essex: 1,
      Franklin: 1,
      Fulton: 1,
      Genesee: 1,
      Greene: 1,
      Hamilton: 1,
      Herkimer: 1,
      Jefferson: 1,
      Lewis: 1,
      Livingston: 1,
      Madison: 1,
      Monroe: 1,
      Montgomery: 1,
      Nassau: 1,
      Niagara: 1,
      Oneida: 1,
      Onondaga: 1,
      Ontario: 1,
      Orange: 1,
      Orleans: 1,
      Oswego: 1,
      Otsego: 1,
      Putnam: 1,
      Rensselaer: 1,
      Rockland: 1,
      'St. Lawrence': 1,
      Saratoga: 1,
      Schenectady: 1,
      Schoharie: 1,
      Schuyler: 1,
      Seneca: 1,
      Steuben: 1,
      Suffolk: 1,
      Sullivan: 1,
      Tioga: 1,
      Tompkins: 1,
      Ulster: 1,
      Warren: 1,
      Washington: 1,
      Wayne: 1,
      Westchester: 1,
      Wyoming: 1,
      Yates: 1,
    });
    expect(counties).toHaveLength(57);
    expect(resolveNyCountyFips('St. Lawrence')).toBe('36089');

    const rows: NyTaxRow[] = [];
    // 793 clean direct candidate keys (including listed check values)
    for (let i = 1; i <= 793; i += 1) {
      const county = counties[(i - 1) % counties.length] ?? 'Albany';
      rows.push(
        makeSyntheticRow({
          tableRow: i,
          county,
          district: `Clean Unit ${String(i)} Fire District`,
          taxStatus: i % 5 === 0 ? 'listed check value' : 'listed factor',
          appCandidates: [`census:${String(900000 + i)}`],
        }),
      );
    }
    // 33 direct candidate keys with pilot/review flags (total direct candidate keys = 826)
    for (let i = 1; i <= 33; i += 1) {
      const tableRow = 793 + i;
      rows.push(
        makeSyntheticRow({
          tableRow,
          county: 'Albany',
          district: `Flagged Unit ${String(i)} Fire District`,
          appCandidates: [`census:${String(950000 + i)}`],
          existingReviewFlags: ['multi-county or namesake'],
        }),
      );
    }
    // 800 unmatched discovery rows (total = 1,626)
    for (let i = 1; i <= 800; i += 1) {
      const tableRow = 826 + i;
      const county = counties[(i - 1) % counties.length] ?? 'Suffolk';
      rows.push(
        makeSyntheticRow({
          tableRow,
          county,
          district: `Discovery Unit ${String(i)} Library`,
          familyHint: 'library',
          taxStatus: i <= 100 ? 'listed check value' : 'listed factor',
        }),
      );
    }

    const report = crosswalkNyTaxTable(rows);
    expect(report.totalRows).toBe(1626);
    expect(report.countyCount).toBe(57);
    expect(report.directCandidateCount).toBe(826);
    expect(report.cleanCandidateCount).toBe(793);
    expect(report.blockedCount).toBe(33);
    expect(report.unmatchedCount).toBe(800);
    expect(new Set(report.entries.map((e) => e.establishesSeatCount))).toEqual(new Set([false]));
  });

  it('blocks all six state-code collision and shared-commission controls while preserving Hyde Park FD019 and distinct board keys', () => {
    const csv = [
      'tax_year,table_row,county,fips,district,family_hint,tax_status,rows_2025,rows_2026,app_candidates,p5_candidates,review',
      // Control 1: Erie Lake View vs Nassau Lakeview sharing 131504
      '2027,363,Erie,36029,Lake View Fire District,fire,listed factor,363,363,census:131504,census:131504,multi-county or namesake',
      '2027,682,Nassau,36059,Lakeview Fire District,fire,listed factor,682,682,,census:131504,multi-county or namesake | P5 county mismatch | P5 review',
      // Control 2: Tioga Waverly-Barton vs Franklin census:153002
      '2027,1423,Tioga,36107,Waverly-Barton Fire District,fire,listed factor,1423,1423,,census:153002,P5 county mismatch | P5 review',
      // Control 3: Chautauqua South Dayton duplicate rows vs Cattaraugus census:216693
      '2027,109,Chautauqua,36013,South Dayton Fire District,fire,listed factor,109,109,,census:216693,duplicate tax row | P5 county mismatch | P5 review',
      '2027,166,Chautauqua,36013,South Dayton Fire District,fire,listed factor,166,166,,census:216693,duplicate tax row | P5 county mismatch | P5 review',
      // Control 4: Rensselaer Hoosick Fire vs Hoosick Joint Fire reverse collision on 109825
      '2027,996,Rensselaer,36083,Hoosick Fire District,fire,listed factor,996,996,census:109825,census:109825,',
      '2027,997,Rensselaer,36083,Hoosick Joint Fire District,fire,listed factor,997,997,,census:109825,',
      // Control 5: Schenectady Niskayuna No. 1 vs No. 2 (keep both boards distinct; block 131597 pending confirmation)
      '2027,1101,Schenectady,36093,Niskayuna Fire District No. 1,fire,listed factor,1101,1101,,,',
      '2027,1102,Schenectady,36093,Niskayuna No. 2 Fire District,fire,listed factor,1102,1102,,census:131597,',
      // Control 6: Combined fire + water commission candidates (Garden City Park + Manhasset-Lakeville)
      '2027,654,Nassau,36059,Garden City Park Fire District,fire,listed factor,654,654,,,test combined commission',
      '2027,655,Nassau,36059,Garden City Park Water District,water,listed factor,655,655,,,test combined commission',
      '2027,696,Nassau,36059,Manhasset-Lakeville Fire District,fire,listed factor,696,696,census:131547,,test combined commission',
      '2027,697,Nassau,36059,Manhasset-Lakeville Water District,water,listed factor,697,697,census:249545,,test combined commission',
      // Confirmed watch reuse: Hyde Park Fire and Water (census:152975 -> FD019)
      '2027,320,Dutchess,36027,Hyde Park Fire and Water District,fire,listed factor,320,320,census:152975,census:152975,',
      // Owner-electorate hold: Fishers Island Ferry District
      '2027,1262,Suffolk,36103,Fishers Island Ferry District,ferry,listed check value,1262,1262,,,',
    ].join('\n');

    const rows = parseNySpecialDistrictTaxCsv(csv);
    expect(rows).toHaveLength(15);

    // Distinct board keys never collapse numbered or functional qualifiers
    expect(normalizeNyTaxDistrictKey('36093', 'Niskayuna Fire District No. 1')).not.toBe(
      normalizeNyTaxDistrictKey('36093', 'Niskayuna No. 2 Fire District'),
    );
    expect(normalizeNyTaxDistrictKey('36059', 'Port Washington Water District')).not.toBe(
      normalizeNyTaxDistrictKey('36059', 'Port Washington Water Pollution Control District'),
    );

    const report = crosswalkNyTaxTable(rows, {
      unitCountyFips: {
        'census:131504': '36029', // Erie
        'census:153002': '36033', // Franklin
        'census:216693': '36009', // Cattaraugus
      },
    });

    // Reverse collisions detected for 131504, 216693, and 109825
    const reverseCodes = new Set(report.reverseCollisions.map((c) => c.stateCode));
    expect(reverseCodes.has('census:131504')).toBe(true);
    expect(reverseCodes.has('census:216693')).toBe(true);
    expect(reverseCodes.has('census:109825')).toBe(true);

    // Duplicate tax rows detected for South Dayton (rows 109 and 166)
    expect(
      report.duplicateTaxKeys.some((d) => d.tableRows.includes(109) && d.tableRows.includes(166)),
    ).toBe(true);

    const byRow = new Map(report.entries.map((e) => [e.row.tableRow, e]));
    for (const blockedRow of [363, 682, 1423, 109, 166, 996, 997, 1102, 654, 655, 696, 697, 1262]) {
      expect(byRow.get(blockedRow)?.status, `row ${String(blockedRow)}`).toBe(
        'blocked_pending_review',
      );
      expect(byRow.get(blockedRow)?.candidateKey).toBeNull();
    }

    // Specific reasons verified
    expect(byRow.get(682)?.blockReasons).toContain('county_mismatch');
    expect(byRow.get(682)?.blockReasons).toContain('reverse_state_code_collision');
    expect(byRow.get(1423)?.blockReasons).toContain('county_mismatch');
    expect(byRow.get(109)?.blockReasons).toContain('duplicate_tax_row');
    expect(byRow.get(996)?.blockReasons).toContain('reverse_state_code_collision');
    expect(byRow.get(1102)?.blockReasons).toContain('state_code_control_hold');
    expect(byRow.get(654)?.blockReasons).toContain('combined_commission_review');
    expect(byRow.get(697)?.blockReasons).toContain('combined_commission_review');
    expect(byRow.get(1262)?.blockReasons).toContain('owner_electorate_hold');

    // Hyde Park confirmed cleanly with FD019 watch preserved
    expect(byRow.get(320)?.status).toBe('clean_direct_candidate');
    expect(byRow.get(320)?.candidateKey).toBe('census:152975');
    expect(byRow.get(320)?.preservesPriorWatch).toBe('FD019');

    // All key state-code controls are registered
    expect(Object.keys(NY_BLOCKED_STATE_CODE_CONTROLS)).toEqual(
      expect.arrayContaining([
        'census:109825',
        'census:131504',
        'census:131597',
        'census:153002',
        'census:216693',
      ]),
    );
  });

  it('never treats missing editions as dissolution or deletion', () => {
    const currentRows = [
      makeSyntheticRow({
        tableRow: 10,
        county: 'Albany',
        district: 'New Label Fire District',
        rows2026: null,
      }),
    ];
    const priorOnly = [
      { county: 'Livingston', district: 'Hemlock No.1 Fire District', priorRow: 560, row2025: 556 },
      { county: 'Monroe', district: 'Sea Breeze Fire District', priorRow: 609, row2025: 604 },
      {
        county: 'Sullivan',
        district: 'Livingston Manor Free Library',
        priorRow: 1381,
        row2025: 1378,
      },
      { county: 'Sullivan', district: 'Roscoe Free Library', priorRow: 1391, row2025: 1388 },
    ];

    const deltas = diffNyTaxTableEditions(currentRows, priorOnly);
    expect(deltas).toHaveLength(5);
    expect(new Set(deltas.map((d) => d.suggestsDissolution))).toEqual(new Set([false]));
    expect(deltas.filter((d) => d.status === 'prior_only_missing_current')).toHaveLength(4);
    expect(deltas.filter((d) => d.status === 'current_missing_prior')).toHaveLength(1);
  });
});
