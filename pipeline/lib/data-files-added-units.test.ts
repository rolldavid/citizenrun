import { describe, expect, it } from 'vitest';
import {
  AddedUnitsFileSchema,
  TxWaterDistrictAliasesFileSchema,
  checkAddedUnitsAgainstTxAliases,
  loadAddedUnits,
  loadTxWaterDistrictAliases,
} from './data-files-added-units.ts';

describe('Texas water district aliases and added-units data files', () => {
  it('loads data/tx-water-district-aliases.yaml with the 10 verified pairs and 29 same-board deduplication entries', async () => {
    const aliases = await loadTxWaterDistrictAliases();
    expect(aliases.length).toBeGreaterThanOrEqual(35);

    const byNum = new Map(aliases.map((a) => [a.state_district_number, a]));
    for (const [num, expectedKey] of [
      ['5987875', 'census:253214'],
      ['7239250', 'census:250910'],
      ['7239375', 'census:250911'],
      ['2307100', 'census:140489'],
      ['4068566', 'census:252211'],
      ['6202048', 'census:252243'],
      ['8018000', 'census:158302'],
      ['9000037', 'census:250880'],
      ['5662150', 'census:252224'],
      ['2276250', 'census:253131'],
      ['5311699', 'census:248089'],
    ] as const) {
      expect(byNum.get(num)?.census_unit_key, num).toBe(expectedKey);
    }

    // Distinct-board guards remain unaliased.
    expect(byNum.get('5090075')?.match_kind).toBe('distinct_board');
    expect(byNum.get('4537250')?.match_kind).toBe('distinct_board');
    // Same-board dedup includes Denton County FWSD 4-A and Lakeside WCID 2B.
    expect(byNum.get('2721844')?.match_kind).toBe('same_board');
    expect(byNum.get('5321250')?.match_kind).toBe('same_board');
  });

  it('loads data/added-units.yaml across TX, CO, CT, OR, and MO with zero TX alias overlap', async () => {
    const [added, aliases] = await Promise.all([loadAddedUnits(), loadTxWaterDistrictAliases()]);
    expect(checkAddedUnitsAgainstTxAliases(added, aliases)).toEqual([]);

    const byState = new Map<string, number>();
    for (const entry of added) {
      byState.set(entry.state, (byState.get(entry.state) ?? 0) + 1);
    }

    expect(byState.get('TX')).toBeGreaterThanOrEqual(249);
    expect(byState.get('CO')).toBe(249);
    expect(byState.get('CT')).toBeLessThanOrEqual(45);
    expect(byState.get('CT')).toBeGreaterThan(0);
    expect(byState.get('OR')).toBeLessThanOrEqual(32);
    expect(byState.get('OR')).toBeGreaterThan(0);
    expect(byState.get('MO')).toBeLessThanOrEqual(120);
    expect(byState.get('MO')).toBeGreaterThanOrEqual(104);

    // Verified active Missouri county health centers (Type 18) elect 5 trustees each (RSMo 205.031).
    const moHealthCenters = added.filter(
      (u) => u.state === 'MO' && u.district_type === 'Health Centers (18)',
    );
    expect(moHealthCenters.length).toBeGreaterThanOrEqual(73);
    expect(moHealthCenters.length).toBe(89);
    expect(moHealthCenters.every((u) => u.board_size === 5 && u.county_geoid !== null)).toBe(true);
    expect(moHealthCenters.reduce((sum, u) => sum + u.board_size, 0)).toBe(445);

    // Three elected Texas emergency boards missing a Census unit are present with 5 directors each.
    const byKey = new Map(added.map((u) => [u.key, u]));
    for (const key of ['tx_esd:103227478', 'tx_esd:103227479', 'tx_esd:103226498']) {
      expect(byKey.get(key)?.board_size).toBe(5);
    }

    // Legacy Metropolitan Districts 5, 6, 8, 9, 10, and 11 are present by LG_ID in Jefferson County.
    for (const id of ['68141', '68142', '68144', '68145', '68146', '68147']) {
      const legacy = byKey.get(`co_dola:${id}`);
      expect(legacy?.county_geoid).toBe('08059');
      expect(legacy?.board_size).toBe(5);
    }

    // Aliased/same-board Texas districts are never duplicated in added-units.yaml.
    expect(byKey.has('tx_water:2721844')).toBe(false);
    expect(byKey.has('tx_water:5321250')).toBe(false);
    expect(byKey.has('tx_water:3403200')).toBe(false);
  });

  it('rejects Texas management districts, Missouri levee/drainage districts, CT private associations, and OR zones', () => {
    const badTxMgmt = AddedUnitsFileSchema.safeParse([
      {
        key: 'tx_water:9990001',
        state: 'TX',
        state_register_id: '9990001',
        name: 'Sample Municipal Management District 1',
        kind: 'special_district',
        district_type: 'Municipal Management District',
        county_geoid: '48201',
        county_name: 'Harris County',
        board_size: 5,
        selection: 'elected',
        status_basis: 'state_register_active',
        source_url: 'https://example.invalid/tx',
      },
    ]);
    expect(badTxMgmt.success).toBe(false);

    const badMoLevee = AddedUnitsFileSchema.safeParse([
      {
        key: 'mo_afr:sample-levee',
        state: 'MO',
        state_register_id: 'sample-levee',
        name: 'Sample River Levee District',
        kind: 'special_district',
        district_type: 'Drainage and Levee Districts (07)',
        county_geoid: null,
        county_name: null,
        board_size: 5,
        selection: 'elected',
        status_basis: 'state_register_active',
        source_url: 'https://example.invalid/mo',
      },
    ]);
    expect(badMoLevee.success).toBe(false);

    const badCtHoa = AddedUnitsFileSchema.safeParse([
      {
        key: 'ct_opm:sample-hoa',
        state: 'CT',
        state_register_id: 'sample-hoa',
        name: 'Sample Oaks Homeowners Association',
        kind: 'special_district',
        district_type: 'Other',
        county_geoid: null,
        county_name: null,
        board_size: 5,
        selection: 'elected',
        status_basis: 'state_register_active',
        source_url: 'https://example.invalid/ct',
      },
    ]);
    expect(badCtHoa.success).toBe(false);

    const badOrZone = AddedUnitsFileSchema.safeParse([
      {
        key: 'or_sos:sample-fire-zone-2',
        state: 'OR',
        state_register_id: 'sample-fire-zone-2',
        name: 'Sample Fire District Zone 2',
        kind: 'special_district',
        district_type: 'Fire',
        county_geoid: null,
        county_name: null,
        board_size: 5,
        selection: 'elected',
        status_basis: 'state_register_active',
        source_url: 'https://example.invalid/or',
      },
    ]);
    expect(badOrZone.success).toBe(false);
  });

  it('rejects duplicate state numbers in tx-water-district-aliases and catches cross-file overlap', () => {
    const dup = TxWaterDistrictAliasesFileSchema.safeParse([
      {
        state_district_number: '1111111',
        state_register_name: 'SAMPLE MUD 1',
        census_unit_key: 'census:111111',
        census_name: 'Sample Mud 1',
        county_geoid: '48201',
        match_kind: 'state_number',
      },
      {
        state_district_number: '1111111',
        state_register_name: 'SAMPLE MUD 1 DUP',
        census_unit_key: 'census:111112',
        census_name: 'Sample Mud 1 Dup',
        county_geoid: '48201',
        match_kind: 'state_number',
      },
    ]);
    expect(dup.success).toBe(false);

    const cross = checkAddedUnitsAgainstTxAliases(
      [
        {
          key: 'tx_water:2721844',
          state: 'TX',
          state_register_id: '2721844',
          name: 'DENTON COUNTY FWSD 4-A',
          kind: 'special_district',
          district_type: 'Fresh Water Supply District',
          county_geoid: '48121',
          county_name: 'Denton County',
          board_size: 5,
          selection: 'elected',
          status_basis: 'state_register_active',
          source_url: 'https://example.invalid/tx',
        },
      ],
      [
        {
          state_district_number: '2721844',
          state_register_name: 'DENTON COUNTY FWSD 4-A',
          census_unit_key: 'census:200916',
          census_name: 'Denton County Fresh Water Supply District No. 4-A',
          county_geoid: '48121',
          match_kind: 'same_board',
          notes: null,
        },
      ],
    );
    expect(cross).toHaveLength(1);
  });

  it('includes verified GA fire, WA districts, NV hospitals, Howard KS, Home Gardens CWD, and Long Island districts while rejecting landowner-held districts', async () => {
    const added = await loadAddedUnits();
    const byKey = new Map(added.map((u) => [u.key, u]));

    // 10 Jackson County GA fire advisory boards (51 posts total)
    const gaFire = added.filter((u) => u.state === 'GA' && u.key.startsWith('ga_jackson:'));
    expect(gaFire).toHaveLength(10);
    expect(gaFire.reduce((sum, u) => sum + u.board_size, 0)).toBe(51);

    // 9 voter-elected WA special districts (Wahkiakum Diking District 5 held under RCW 85.38)
    const waDistricts = added.filter((u) => u.state === 'WA');
    expect(waDistricts).toHaveLength(9);

    // 4 NV county hospital districts
    expect(added.filter((u) => u.state === 'NV')).toHaveLength(4);

    // Howard city, KS (Elk County seat, FIPS 2033250)
    const howard = byKey.get('ks_census:2033250');
    expect(howard).toMatchObject({
      state: 'KS',
      kind: 'city',
      name: 'Howard city',
      county_geoid: '20049',
      place_geoid: '2033250',
    });

    // Riverside County voter-elected Home Gardens County Water District (Napa landowner districts held)
    expect(byKey.get('ca_riv:home-gardens-cwd')).toMatchObject({
      state: 'CA',
      name: 'Home Gardens County Water District',
      county_geoid: '06065',
      board_size: 5,
    });

    // 6 Long Island elected park & sanitary districts
    expect(added.filter((u) => u.state === 'NY' && u.key.startsWith('ny_li:'))).toHaveLength(6);

    // Landowner-voted CA reclamation / California Water districts and WA RCW 85.38 diking districts rejected
    expect(
      AddedUnitsFileSchema.safeParse([
        {
          key: 'ca_riv:napa-reclamation-2109',
          state: 'CA',
          state_register_id: '2109',
          name: 'Napa River Reclamation District 2109',
          kind: 'special_district',
          district_type: 'Reclamation District',
          county_geoid: '06055',
          county_name: 'Napa County',
          board_size: 5,
          selection: 'elected',
          status_basis: 'statutory_active',
          source_url: 'https://example.invalid/ca',
        },
      ]).success,
    ).toBe(false);

    expect(
      AddedUnitsFileSchema.safeParse([
        {
          key: 'wa_sos:wahkiakum-diking-5',
          state: 'WA',
          state_register_id: 'wahkiakum-diking-5',
          name: 'Diking District 5 of Wahkiakum',
          kind: 'special_district',
          district_type: 'Diking District',
          county_geoid: '53069',
          county_name: 'Wahkiakum County',
          board_size: 3,
          selection: 'elected',
          status_basis: 'state_register_active',
          source_url: 'https://example.invalid/wa',
        },
      ]).success,
    ).toBe(false);
  });
});
