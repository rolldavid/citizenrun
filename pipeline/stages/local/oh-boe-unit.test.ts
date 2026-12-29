import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { OH_BOE_LOOKUP, ohioBoeRows } from '../../sources/state-local-rosters/oh-boe-lookup.ts';
import { directoryHolderOf, placeDirectoryRows } from '../s09-local.ts';
import type { DirectoryUnitRef } from './directory-match.ts';
import {
  ohioBoeOfficerTitle,
  ohioBoeUnit,
  ohioSchoolCore,
  oneCountyForEachOffice,
  withoutReplacedOfficers,
} from './oh-boe-unit.ts';

function unit(kind: DirectoryUnitRef['kind'], name: string, county: string | null) {
  return { source_key: name, kind, name, state: 'OH', county, parent_key: null };
}
const units: readonly DirectoryUnitRef[] = [
  unit('county', 'Alpha County', null),
  unit('county', 'Beta County', null),
  unit('city', 'Sampleton Harbor village', 'Alpha County'),
  unit('township', 'Testville township', 'Alpha County'),
  unit('city', 'Testville village', 'Alpha County'),
  unit('township', 'Alpha township', 'Beta County'),
  unit('city', 'Crossing city', 'Beta County'),
  unit('city', 'De Mock village', 'Alpha County'),
  unit('city', 'Mock City village', 'Beta County'),
  unit('city', 'Twin City village', 'Beta County'),
  unit('city', 'Twin city', 'Gamma County'),
  unit('school_district', 'Sampleton Harbor Exem Sch Dist', 'Alpha County'),
  unit('school_district', 'Mock Vall City Sch Dist', 'Alpha County'),
  unit('school_district', 'Mock Vall Local Sch Dist', 'Alpha County'),
  unit('school_district', 'Crossing City Sch Dt', 'Beta County'),
  unit('school_district', 'Fixture Local Sch Dist', 'Alpha County'),
  unit('school_district', 'Fixture Loc Sch District', 'Beta County'),
];
function find(
  kind: Parameters<typeof ohioBoeUnit>[0]['unit_kind'],
  name: string,
  county = 'Alpha',
) {
  return ohioBoeUnit(
    { unit_kind: kind, unit_name: name, unit_county: county === '' ? null : `${county} County` },
    units,
  );
}

describe('Ohio board of elections places', () => {
  it('finds a place of the county by its full or its short name', () => {
    expect(find('village', 'Sampleton Harbor')).toBe('Sampleton Harbor village');
    expect(find('city', 'Sampleton')).toBe('Sampleton Harbor village');
    expect(find('city', 'Testville')).toBe('Testville village');
    expect(find('township', 'Testville Township')).toBe('Testville township');
    expect(find('city', 'Demock')).toBe('De Mock village');
    expect(find('city', 'Demock', 'Beta')).toBeNull();
    expect(find('township', 'Test Ville Township')).toBe('Testville township');
    expect(find('school_district', 'Sampleton')).toBe('Sampleton Harbor Exem Sch Dist');
    expect(find('school_district', 'Mock Vall City School District')).toBe(
      'Mock Vall City Sch Dist',
    );
  });

  it('finds a city or district that only reaches into the county, never a township', () => {
    expect(find('city', 'Crossing City')).toBe('Crossing city');
    expect(find('school_district', 'Crossing City School District')).toBe('Crossing City Sch Dt');
    expect(find('township', 'Alpha Township')).toBeNull();
    expect(find('village', 'Mock City')).toBe('Mock City village');
    expect(find('city', 'Twin City')).toBeNull();
  });

  it('gives no place when two fit', () => {
    expect(find(null, 'Testville')).toBeNull();
    expect(find('school_district', 'Mock Vall')).toBeNull();
    expect(find('school_district', 'Fixture Local School District')).toBe('Fixture Local Sch Dist');
    expect(find('school_district', 'Fixture Local School District', 'Gamma')).toBeNull();
    expect(find(null, 'Alpha')).toBeNull();
    expect(find('city', 'Nowhere')).toBeNull();
  });

  it('names the offices beside the governing body', () => {
    expect(ohioSchoolCore('Sampleton Harbor Ex Vlg Sch Dist')).toBe('sampleton harbor');
    expect(ohioBoeOfficerTitle('Testville township', 'Township Fiscal Officer')).toBe(
      'Testville township Fiscal Officer',
    );
    expect(ohioBoeOfficerTitle('Testville village', 'Fiscal Officer')).toBeNull();
    expect(ohioBoeOfficerTitle('Crossing city', 'President of Council')).toBe(
      'Crossing city President of Council',
    );
    expect(ohioBoeOfficerTitle('Crossing city', 'Council Member')).toBeNull();
  });
});

describe('officers a later source replaced', () => {
  const holding = (
    directory: string | undefined,
    last: string,
    day: string,
    officeKey = 'mayor',
  ) => ({
    ...(directory === undefined ? {} : { directory }),
    officeKey,
    first: 'Avery',
    last,
    proof: { checked_at: `${day}T12:00:00.000Z` },
  });
  const kept = (...holdings: readonly ReturnType<typeof holding>[]) =>
    withoutReplacedOfficers(holdings, 'list', new Set(['mayor'])).map((row) => row.last);

  it('gives way on an office of one seat to a different person of the same weeks or later', () => {
    const list = holding('list', 'Example', '2026-12-20');
    expect(kept(list, holding('other', 'Fixture', '2026-12-10'))).toEqual(['Fixture']);
    expect(kept(list, holding(undefined, 'Fixture', '2027-11-01'))).toEqual(['Fixture']);
    expect(kept(list, holding('other', 'Example', '2027-11-01'))).toHaveLength(2);
    expect(kept(list, holding('other', 'Fixture', '2026-11-01'))).toHaveLength(2);
    expect(kept(list, holding('other', 'Fixture', '2027-11-01', 'council'))).toHaveLength(2);
    expect(
      kept({ ...list, officeKey: 'council' }, holding('other', 'Fixture', '2027-11-01', 'council')),
    ).toHaveLength(2);
  });
});

describe('a town or district on the lists of two counties', () => {
  const holding = (page: string, last: string, officeKey = 'board', directory = 'list') => ({
    directory,
    officeKey,
    last,
    proof: { source_url: page },
  });
  const kept = (
    home: string | null,
    ...holdings: readonly ReturnType<typeof holding>[]
  ): string[] => oneCountyForEachOffice(holdings, 'list', () => home).map((row) => row.last);

  it('takes each office from one county, its own before the others', () => {
    const own = [holding('alpha', 'Example')];
    const next = [holding('beta', 'Fixture'), holding('beta', 'Sample')];
    expect(kept('alpha', ...next, ...own)).toEqual(['Example']);
    expect(kept('gamma', ...own, ...next)).toEqual(['Fixture', 'Sample']);
    expect(kept(null, holding('beta', 'Fixture'), holding('alpha', 'Example'))).toEqual([
      'Example',
    ]);
    // Another office and another source are not touched.
    expect(
      kept(
        'alpha',
        ...own,
        holding('beta', 'Mayor', 'mayor'),
        holding('beta', 'Site', 'board', ''),
      ),
    ).toEqual(['Example', 'Mayor', 'Site']);
  });
});

describe('Ohio board of elections rows in the local stage', () => {
  const county = jurisdiction('census:390001', { state: 'OH', name: 'Alpha County' });
  const place = (key: string, kind: 'city' | 'township', name: string) =>
    jurisdiction(key, { state: 'OH', kind, name });
  const places = [
    county,
    place('census:390002', 'township', 'Testville township'),
    place('census:390003', 'city', 'Testville village'),
    place('census:390004', 'city', 'Crossing city'),
  ];
  const offices = [
    ['alpha-commission', 'census:390001', 'county-commission', 'Board of Commissioners', 3],
    ['twp-board', 'census:390002', 'township-board', 'Board of Trustees', 3],
    ['twp-fiscal', 'census:390002', 'township-officer', 'Fiscal Officer', 1],
    ['village-council', 'census:390003', 'city-council', 'Council', 6],
    ['city-council', 'census:390004', 'city-council', 'Council', 7],
    ['city-president', 'census:390004', 'city-officer', 'President of Council', 1],
  ] as const;
  const day = '2026-12-26';

  function seated(titles: readonly string[]) {
    const blocks = titles.map((title, i) => ({
      title,
      totalSeats: null,
      termYears: 4,
      officeCode: null,
      name: `Avery ${'ABCDEFGH'.charAt(i)}example`,
      party: null,
      termBegin: '2026-01-01',
      termEnd: '2029-12-31',
      nextElection: null,
      status: '' as const,
    }));
    const { rows } = ohioBoeRows(blocks, {
      county: 'Alpha',
      sourceUrl: 'https://lookup.boe.ohio.gov/vtrapp/alpha/cnm.aspx',
      readOn: day,
      today: day,
      asOf: day,
    });
    const nameOf = new Map(places.map((unit) => [unit.source_key, unit.name]));
    const placed = placeDirectoryRows({
      refs: offices.map(([slug, unitKey]) =>
        officeRef(slug, { jurisdiction_key: unitKey, county_geoid: '39001' }),
      ),
      records: new Map(
        offices.map(([slug, unitKey, type, title, seats]) => [
          slug,
          office(slug, {
            jurisdiction_key: unitKey,
            office_type_id: type,
            title: `${nameOf.get(unitKey) ?? ''} ${title}`,
            seats,
          }),
        ]),
      ),
      rows: rows.map(({ row }) => directoryHolderOf(row)).filter((row) => row !== null),
      outcomes: { [OH_BOE_LOOKUP.key]: 'ok' },
      units: places,
      offices: offices.map(([slug, unitKey, type, , seats]) => ({
        slug,
        jurisdictionKey: unitKey,
        officeTypeId: type,
        seats,
        label: null,
      })),
      checkedAt: `${day}T12:00:00.000Z`,
      today: day,
    });
    return placed.holdings.map((holding) => holding.officeKey);
  }

  it('seats boards and the officers beside them, and no other board on a council', () => {
    expect(seated(['Testville Township Trustee'])).toEqual(['twp-board']);
    expect(seated(['Fiscal Officer (Testville Township)'])).toEqual(['twp-fiscal']);
    expect(seated(['TESTVILLE VILLAGE - MEMBER OF COUNCIL'])).toEqual(['village-council']);
    expect(seated(['President of Council (Crossing)'])).toEqual(['city-president']);
    expect(seated(['President of Council (Testville Village)'])).toEqual([]);
    expect(seated(['TESTVILLE VILLAGE BOARD OF TRUSTEES OF PUBLIC AFFAIRS'])).toEqual([]);
    expect(seated(['COUNTY COMMISSIONER'])).toEqual(['alpha-commission']);
  });

  it('keeps officials seated 35 days after capture until printed term end and drops expired ones', () => {
    const readOn = '2026-12-20';
    const blocks = [
      {
        title: 'Testville Township Trustee',
        totalSeats: 3,
        termYears: 4,
        officeCode: null,
        name: 'Avery Longterm',
        party: null,
        termBegin: '2026-01-01',
        termEnd: '2029-12-31',
        nextElection: '2029-11-06',
        status: '' as const,
      },
      {
        title: 'Fiscal Officer (Testville Township)',
        totalSeats: 1,
        termYears: 4,
        officeCode: null,
        name: 'Blake Shortterm',
        party: null,
        termBegin: '2024-04-01',
        termEnd: '2027-01-15',
        nextElection: '2027-11-02',
        status: '' as const,
      },
    ];
    const nameOf = new Map(places.map((unit) => [unit.source_key, unit.name]));
    const placeOn = (today: string) => {
      const { rows } = ohioBoeRows(blocks, {
        county: 'Alpha',
        sourceUrl: 'https://lookup.boe.ohio.gov/vtrapp/alpha/cnm.aspx',
        readOn,
        today,
        asOf: readOn,
      });
      return placeDirectoryRows({
        refs: offices.map(([slug, unitKey]) =>
          officeRef(slug, { jurisdiction_key: unitKey, county_geoid: '39001' }),
        ),
        records: new Map(
          offices.map(([slug, unitKey, type, title, seats]) => [
            slug,
            office(slug, {
              jurisdiction_key: unitKey,
              office_type_id: type,
              title: `${nameOf.get(unitKey) ?? ''} ${title}`,
              seats,
            }),
          ]),
        ),
        rows: rows.map(({ row }) => directoryHolderOf(row)).filter((row) => row !== null),
        outcomes: { [OH_BOE_LOOKUP.key]: 'ok' },
        units: places,
        offices: offices.map(([slug, unitKey, type, , seats]) => ({
          slug,
          jurisdictionKey: unitKey,
          officeTypeId: type,
          seats,
          label: null,
        })),
        checkedAt: `${readOn}T15:00:00.000Z`,
        today,
      }).holdings.map((h) => `${h.officeKey}:${h.name}`);
    };
    // 35 days after capture (> 21 days): unexpired trustee remains seated and recently ended
    // fiscal officer stays within the one-year reader floor so stage 9 can mark it past-term.
    expect(placeOn('2027-01-25')).toEqual([
      'twp-board:Avery Longterm',
      'twp-fiscal:Blake Shortterm',
    ]);
    // Past the one-year reader floor for the fiscal officer, only the trustee remains seated.
    expect(placeOn('2028-01-16')).toEqual(['twp-board:Avery Longterm']);
    // Past the one-year reader floor for the trustee's printed term end: nobody remains seated.
    expect(placeOn('2031-01-01')).toEqual([]);
  });
});
