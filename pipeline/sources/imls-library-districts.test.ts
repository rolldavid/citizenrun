import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CensusUnitSummary } from './hud-housing-authorities.ts';
import {
  ImlsLayoutError,
  isCensusLibraryDistrict,
  matchImlsToCensusLibraryDistricts,
  readImlsPlsAdministrativeEntities,
} from './imls-library-districts.ts';

describe('imls-library-districts', () => {
  it('reads LIBNAME, STABR, ZIP, and PHONE from PLS_FY24_AE CSV and normalises values', async () => {
    const csv = [
      'STABR,FSCSKEY,LIBNAME,ADDRESS,CITY,ZIP,PHONE,C_LEGBAS',
      'IL,IL0001,FOUNTAIN OF YOUTH PUBLIC LIBRARY DISTRICT,100 MAIN ST,OAKDALE,60101,630-555-2100,LD',
      'MA,MA0002,BOSTON PUBLIC LIBRARY,700 BOYLSTON ST,BOSTON,2116,(617) 536-5400,CI',
      'OH,OH0003,MISSING PHONE LIBRARY DISTRICT,50 ELM ST,DAYTON,45402,-1,LD',
      'TX,TX0004,EMERGENCY PHONE LIBRARY,10 OAK ST,AUSTIN,78701,911,CI',
    ].join('\n');

    const rows = await readImlsPlsAdministrativeEntities(Readable.from([csv]));
    expect(rows).toEqual([
      {
        fscskey: 'IL0001',
        libname: 'FOUNTAIN OF YOUTH PUBLIC LIBRARY DISTRICT',
        stabr: 'IL',
        zip: '60101',
        phone: '6305552100',
        c_legbas: 'LD',
      },
      {
        fscskey: 'MA0002',
        libname: 'BOSTON PUBLIC LIBRARY',
        stabr: 'MA',
        zip: '02116',
        phone: '6175365400',
        c_legbas: 'CI',
      },
      {
        fscskey: 'OH0003',
        libname: 'MISSING PHONE LIBRARY DISTRICT',
        stabr: 'OH',
        zip: '45402',
        phone: null,
        c_legbas: 'LD',
      },
      {
        fscskey: 'TX0004',
        libname: 'EMERGENCY PHONE LIBRARY',
        stabr: 'TX',
        zip: '78701',
        phone: null,
        c_legbas: 'CI',
      },
    ]);
  });

  it('throws ImlsLayoutError when a required column is missing from the header', async () => {
    const badCsv = 'STABR,LIBNAME,ZIP\nIL,EXAMPLE LIBRARY,60101\n';
    await expect(readImlsPlsAdministrativeEntities(Readable.from([badCsv]))).rejects.toThrow(
      ImlsLayoutError,
    );
  });

  it('matches exclusively to Census library special districts and skips city libraries', () => {
    const censusUnits: CensusUnitSummary[] = [
      {
        pid6: '170901',
        unit_name: 'FOUNTAIN OF YOUTH PUBLIC LIBRARY DISTRICT',
        state: 'IL',
        zip: '60101',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: true,
      },
      {
        pid6: '250001',
        unit_name: 'CITY OF BOSTON',
        state: 'MA',
        zip: '02116',
        tab: 'General Purpose',
        function_name: null,
        active: true,
      },
      {
        pid6: '250002',
        unit_name: 'BOSTON PUBLIC LIBRARY',
        state: 'MA',
        zip: '02116',
        tab: 'General Purpose',
        function_name: null,
        active: true,
      },
      {
        pid6: '170902',
        unit_name: 'INACTIVE LIBRARY DISTRICT',
        state: 'IL',
        zip: '60102',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: false,
      },
    ];

    expect(censusUnits.map((unit) => isCensusLibraryDistrict(unit))).toEqual([
      true,
      false,
      false,
      false,
    ]);

    const matched = matchImlsToCensusLibraryDistricts(
      [
        {
          fscskey: 'IL0001',
          libname: 'Fountain of Youth Public Library District',
          stabr: 'IL',
          zip: '60101',
          phone: '6305552100',
          c_legbas: 'LD',
        },
        {
          fscskey: 'MA0002',
          libname: 'Boston Public Library',
          stabr: 'MA',
          zip: '02116',
          phone: '6175365400',
          c_legbas: 'CI',
        },
        {
          fscskey: 'IL0002',
          libname: 'Inactive Library District',
          stabr: 'IL',
          zip: '60102',
          phone: '6305552222',
          c_legbas: 'LD',
        },
      ],
      censusUnits,
      { checkedAt: '2026-12-24' },
    );

    expect(matched.matchedDistricts).toBe(1);
    expect(matched.skippedNonDistricts).toBe(2);
    expect(matched.contacts).toHaveLength(1);
    expect(matched.contacts[0]).toMatchObject({
      owner_kind: 'unit',
      owner_key: 'census:170901',
      kind: 'phone',
      value: '(630) 555-2100',
      label: 'public library',
      source_id: 'imls-library-districts',
      confirmation: 'single_source',
      official_role: null,
      recipient_title: null,
    });
    expect(matched.contacts[0]?.source_key).toMatch(/^unit\|census:170901\|phone\|/);
    expect(matched.phoneObservations).toHaveLength(1);
  });

  it('uses ZIP disambiguation when two library districts share the same name in a state', () => {
    const censusUnits: CensusUnitSummary[] = [
      {
        pid6: '180101',
        unit_name: 'UNION PUBLIC LIBRARY DISTRICT',
        state: 'IL',
        zip: '60180',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: true,
      },
      {
        pid6: '180102',
        unit_name: 'UNION PUBLIC LIBRARY DISTRICT',
        state: 'IL',
        zip: '62952',
        tab: 'Special District',
        function_name: '52 - LIBRARIES',
        active: true,
      },
    ];

    const matched = matchImlsToCensusLibraryDistricts(
      [
        {
          fscskey: 'IL0101',
          libname: 'Union Public Library District',
          stabr: 'IL',
          zip: '62952',
          phone: '6185554100',
          c_legbas: 'LD',
        },
      ],
      censusUnits,
      { checkedAt: '2026-12-24' },
    );

    expect(matched.matchedDistricts).toBe(1);
    expect(matched.contacts[0]?.owner_key).toBe('census:180102');
    expect(matched.contacts[0]?.value).toBe('(618) 555-4100');
  });
});
