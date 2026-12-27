import { describe, expect, it } from 'vitest';
import type { BJurisdiction } from '@citizenrun/shared';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { CedaWinner } from '../state-results/ca-ceda.ts';
import { CEDA_2024_REPORTS } from '../state-results/ca-ceda.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  CA_CEDA_2024_WINNERS,
  cedaCityCouncilDistrictRows,
  cedaCountyCsdWinnerRows,
  cedaSchoolWinnerRows,
  enrichCaliforniaRosterCitySeats,
  normalizeCedaCsdName,
  normalizeCedaSchoolDistrictName,
  readCaCeda2024Winners,
} from './ca-ceda-winners.ts';
import { CA_ROSTER } from './ca.ts';
import { directoryRow, holderName } from './types.ts';

function winner(overrides: Partial<CedaWinner>): CedaWinner {
  return {
    book: 'school',
    county: 'ALAMEDA',
    electionDate: '2024-11-05',
    city: null,
    office: 'Fixture Unified',
    seat: '2',
    term: 'Full',
    firstName: 'Jordan',
    lastName: 'Rivera',
    fullName: 'Jordan Rivera',
    ballotDesignation: 'Educator',
    termEnd: '2028-12-08',
    isCountyBoardOfEducation: false,
    isCommunityServicesDistrict: false,
    ...overrides,
  };
}

describe('ca-ceda-2024-winners directory reader', () => {
  it('normalizes school, community college, and community services district names', () => {
    expect(normalizeCedaSchoolDistrictName('Hayward Unified')).toBe(
      'Hayward Unified School District',
    );
    expect(normalizeCedaSchoolDistrictName('San Joaquin Delta Community College')).toBe(
      'San Joaquin Delta Community College District',
    );
    expect(normalizeCedaSchoolDistrictName('Capay Joint Union Elementary')).toBe(
      'Capay Joint Union Elementary School District',
    );
    expect(normalizeCedaCsdName('DIRECTOR, Arvin CSD')).toBe('Arvin Community Services District');
    expect(normalizeCedaCsdName('DIRECTOR, Dublin-San Ramon SD')).toBe(
      'Dublin-San Ramon Services District',
    );
  });

  it('converts full-term school, county BOE, CSD, and city winners while skipping short terms and deduplicating cross-county districts', () => {
    const schoolRows = cedaSchoolWinnerRows(
      [
        winner({
          county: 'ALAMEDA',
          office: 'Livermore Valley Joint Unified',
          seat: '3',
          fullName: 'Elena Vasquez',
          firstName: 'Elena',
          lastName: 'Vasquez',
        }),
        // Same multi-county district printed in a second county -> deduplicated
        winner({
          county: 'CONTRA COSTA',
          office: 'Livermore Valley Joint Unified',
          seat: '3',
          fullName: 'Elena Vasquez',
          firstName: 'Elena',
          lastName: 'Vasquez',
        }),
        // Short term ended Dec 2026 -> skipped
        winner({
          county: 'ALAMEDA',
          office: 'Hayward Unified',
          seat: null,
          term: 'Short',
          termEnd: '2026-12-04',
          fullName: 'Short Term',
          firstName: 'Short',
          lastName: 'Term',
        }),
        // County Board of Education -> isolated on county unit
        winner({
          county: 'ALAMEDA',
          office: 'Alameda County Office of Education',
          seat: '5',
          fullName: 'Morgan Cho',
          firstName: 'Morgan',
          lastName: 'Cho',
          isCountyBoardOfEducation: true,
        }),
      ],
      '2026-12-27',
    );

    expect(schoolRows.rows).toHaveLength(2);
    expect(schoolRows.rows[0]).toMatchObject({
      directory: 'ca-ceda-2024-winners',
      unit: {
        state: 'CA',
        name: 'Livermore Valley Joint Unified School District',
        kind: 'school_district',
        county: 'Alameda',
      },
      officeTitle: 'Governing Board Member',
      bodyName: 'Board of Education',
      seat: 'Trustee Area 3',
      termEnd: '2028-12-08',
    });
    expect(schoolRows.rows[1]).toMatchObject({
      directory: 'ca-ceda-2024-winners',
      unit: { state: 'CA', name: 'Alameda', kind: 'county', county: 'Alameda' },
      officeTitle: 'County Board of Education Member',
      bodyName: 'County Board of Education',
      seat: 'Trustee Area 5',
      termEnd: '2028-12-08',
    });

    const csdRows = cedaCountyCsdWinnerRows(
      [
        winner({
          book: 'county',
          county: 'KERN',
          office: 'DIRECTOR, Boron CSD',
          seat: null,
          termEnd: '2028-12-01',
          fullName: 'Robert Kostopoulos',
          firstName: 'Robert',
          lastName: 'Kostopoulos',
          isCommunityServicesDistrict: true,
        }),
        // Non-CSD county office is excluded from CSD conversion
        winner({
          book: 'county',
          county: 'KERN',
          office: 'COUNTY SUPERVISOR',
          seat: '1',
          termEnd: '2028-12-01',
          fullName: 'Supervisor Name',
          firstName: 'Supervisor',
          lastName: 'Name',
          isCommunityServicesDistrict: false,
        }),
      ],
      '2026-12-27',
    );

    expect(csdRows.rows).toHaveLength(1);
    expect(csdRows.rows[0]).toMatchObject({
      unit: {
        state: 'CA',
        name: 'Boron Community Services District',
        kind: 'special_district',
        county: 'Kern',
      },
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      termEnd: '2028-12-01',
    });

    const cityRows = cedaCityCouncilDistrictRows(
      [
        winner({
          book: 'city',
          county: 'SOLANO',
          city: 'Dixon',
          office: 'CITY COUNCIL',
          seat: '1',
          termEnd: '2028-12-01',
          fullName: 'Alexandria Morales',
          firstName: 'Alexandria',
          lastName: 'Morales',
        }),
        // March 2024 or non-council city row excluded from Nov 2024 council district join
        winner({
          book: 'city',
          county: 'SOLANO',
          city: 'Dixon',
          electionDate: '2024-03-05',
          office: 'CITY COUNCIL',
          seat: '2',
          termEnd: '2028-12-01',
          fullName: 'March Winner',
          firstName: 'March',
          lastName: 'Winner',
        }),
      ],
      '2026-12-27',
    );
    expect(cityRows.rows).toHaveLength(1);
    expect(cityRows.rows[0]?.seat).toBe('District 1');
  });

  it('joins unseated ca-roster city council members to CEDA 2024 districts without overwriting fresher rosters or seating departed members', () => {
    const rosterUnseated = directoryHolderOf(
      directoryRow({
        directory: CA_ROSTER.key,
        unit: { state: 'CA', name: 'Dixon', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: null,
        holder: holderName('Alex Morales'),
        sourceUrl: 'https://admin.cdn.sos.ca.gov/ca-roster/2026/cities-towns.pdf',
        quote: 'City Council: Alex Morales',
        readOn: '2026-12-27',
      }),
    );
    const rosterAmbiguous = directoryHolderOf(
      directoryRow({
        directory: CA_ROSTER.key,
        unit: { state: 'CA', name: 'Fairfield', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: null,
        holder: holderName('Jamie Patel'),
        sourceUrl: 'https://admin.cdn.sos.ca.gov/ca-roster/2026/cities-towns.pdf',
        quote: 'City Council: Jamie Patel',
        readOn: '2026-12-27',
      }),
    );
    const cedaDixon = directoryHolderOf(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: 'Dixon', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: 'District 1',
        holder: holderName('Alexandria Morales'),
        termEnd: '2028-12-01',
        sourceUrl: CEDA_2024_REPORTS.city.url,
        quote: 'Dixon | City Council | District 1 | Alexandria Morales',
        readOn: '2026-12-27',
      }),
    );
    // Departed 2024 winner no longer on ca-roster -> must NOT be seated directly
    const cedaDeparted = directoryHolderOf(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: 'Dixon', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: 'District 2',
        holder: holderName('Former Member'),
        termEnd: '2028-12-01',
        sourceUrl: CEDA_2024_REPORTS.city.url,
        quote: 'Dixon | City Council | District 2 | Former Member',
        readOn: '2026-12-27',
      }),
    );
    // Two distinct surnames for the same (city, district) -> refuse!
    const cedaFairfieldA = directoryHolderOf(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: 'Fairfield', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: 'District 3',
        holder: holderName('Jamie Patel'),
        termEnd: '2028-12-01',
        sourceUrl: CEDA_2024_REPORTS.city.url,
        quote: 'Fairfield | City Council | District 3 | Jamie Patel',
        readOn: '2026-12-27',
      }),
    );
    const cedaFairfieldB = directoryHolderOf(
      directoryRow({
        directory: CA_CEDA_2024_WINNERS.key,
        unit: { state: 'CA', name: 'Fairfield', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: 'District 3',
        holder: holderName('Taylor Gomez'),
        termEnd: '2028-12-01',
        sourceUrl: CEDA_2024_REPORTS.city.url,
        quote: 'Fairfield | City Council | District 3 | Taylor Gomez',
        readOn: '2026-12-27',
      }),
    );

    const inputRows = [
      rosterUnseated,
      rosterAmbiguous,
      cedaDixon,
      cedaDeparted,
      cedaFairfieldA,
      cedaFairfieldB,
    ].filter((r) => r !== null);

    const result = enrichCaliforniaRosterCitySeats(inputRows);
    expect(result.enriched).toBe(1);
    expect(result.skippedAmbiguous).toBe(2);
    expect(result.cityRowsDropped).toBe(4);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      directory: CA_ROSTER.key,
      unit_name: 'Dixon',
      name: 'Alex Morales',
      seat: 'District 1',
    });
    expect(result.rows[1]).toMatchObject({
      directory: CA_ROSTER.key,
      unit_name: 'Fairfield',
      name: 'Jamie Patel',
      seat: null,
    });
  });

  it('fetches all three 2024 workbooks into one directory read via readCaCeda2024Winners', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [CEDA_2024_REPORTS.school.url]: { body: '%PDF-school', contentType: 'application/pdf' },
      [CEDA_2024_REPORTS.county.url]: { body: '%PDF-county', contentType: 'application/pdf' },
      [CEDA_2024_REPORTS.city.url]: { body: '%PDF-city', contentType: 'application/pdf' },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-27T12:00:00.000Z'),
    });

    const read = await readCaCeda2024Winners(ctx, {
      parseBook: (book) => {
        if (book === 'school') {
          return Promise.resolve([
            winner({ office: 'Fixture Unified', seat: '1', fullName: 'Sam Lee' }),
          ]);
        }
        if (book === 'county') {
          return Promise.resolve([
            winner({
              book: 'county',
              county: 'KERN',
              office: 'DIRECTOR, Arvin CSD',
              seat: null,
              termEnd: '2028-12-01',
              fullName: 'Maria Cruz',
              firstName: 'Maria',
              lastName: 'Cruz',
              isCommunityServicesDistrict: true,
            }),
          ]);
        }
        return Promise.resolve([
          winner({
            book: 'city',
            county: 'SOLANO',
            city: 'Dixon',
            office: 'CITY COUNCIL',
            seat: '1',
            termEnd: '2028-12-01',
            fullName: 'Alexandria Morales',
            firstName: 'Alexandria',
            lastName: 'Morales',
          }),
        ]);
      },
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe('ca-ceda-2024-winners');
    expect(read.counts.documents).toBe(3);
    expect(read.rows).toHaveLength(3);
  });

  it('places CEDA school, county BOE (isolated from supervisors), CSD, and enriched ca-roster city seats via placeDirectoryRows', () => {
    const units: BJurisdiction[] = [
      {
        source_key: 'census:060001',
        state: 'CA',
        kind: 'county',
        name: 'Alameda County',
        parent_key: 'state:CA',
        website: null,
      },
      {
        source_key: 'census:060029',
        state: 'CA',
        kind: 'county',
        name: 'Kern County',
        parent_key: 'state:CA',
        website: null,
      },
      {
        source_key: 'census:060095',
        state: 'CA',
        kind: 'county',
        name: 'Solano County',
        parent_key: 'state:CA',
        website: null,
      },
      {
        source_key: 'census:060002',
        state: 'CA',
        kind: 'school_district',
        name: 'Fixture Unified School District',
        parent_key: 'state:CA',
        website: null,
      },
      {
        source_key: 'census:060003',
        state: 'CA',
        kind: 'special_district',
        name: 'Arvin Community Services District',
        parent_key: 'state:CA',
        website: null,
      },
      {
        source_key: 'census:060004',
        state: 'CA',
        kind: 'city',
        name: 'Dixon city',
        parent_key: 'state:CA',
        website: null,
      },
    ];

    const refs = [
      {
        office_slug: 'ca-alameda-county-supervisor-1',
        jurisdiction_key: 'census:060001',
        county_geoid: '06001',
        district_key: null,
      },
      {
        office_slug: 'ca-kern-county-ref',
        jurisdiction_key: 'census:060029',
        county_geoid: '06029',
        district_key: null,
      },
      {
        office_slug: 'ca-solano-county-ref',
        jurisdiction_key: 'census:060095',
        county_geoid: '06095',
        district_key: null,
      },
      {
        office_slug: 'ca-fixture-unified-school-district-board',
        jurisdiction_key: 'census:060002',
        county_geoid: '06001',
        district_key: null,
      },
      {
        office_slug: 'ca-arvin-csd-director',
        jurisdiction_key: 'census:060003',
        county_geoid: '06029',
        district_key: null,
      },
      {
        office_slug: 'ca-dixon-city-city-council-1',
        jurisdiction_key: 'census:060004',
        county_geoid: '06095',
        district_key: null,
      },
    ];

    const offices = [
      {
        slug: 'ca-alameda-county-supervisor-1',
        jurisdictionKey: 'census:060001',
        officeTypeId: 'county-commission',
        label: 'District 1',
        seats: 1,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'ca-alameda-county-board-of-education-member',
        jurisdictionKey: 'census:060001',
        officeTypeId: 'school-board',
        label: null,
        seats: 5,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'ca-fixture-unified-school-district-board',
        jurisdictionKey: 'census:060002',
        officeTypeId: 'school-board',
        label: null,
        seats: 5,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'ca-arvin-csd-director',
        jurisdictionKey: 'census:060003',
        officeTypeId: 'special-district-board',
        label: null,
        seats: 5,
        jurisdictionDistrictLabel: false,
      },
      {
        slug: 'ca-dixon-city-city-council-1',
        jurisdictionKey: 'census:060004',
        officeTypeId: 'city-council',
        label: 'District 1',
        seats: 1,
        jurisdictionDistrictLabel: false,
      },
    ];

    const records = new Map([
      [
        'ca-alameda-county-supervisor-1',
        { title: 'Alameda County Supervisor District 1', placeholder: false },
      ],
      [
        'ca-alameda-county-board-of-education-member',
        {
          title: 'Alameda County Board of Education Member',
          placeholder: false,
          seat_count_known: true,
        },
      ],
      [
        'ca-fixture-unified-school-district-board',
        {
          title: 'Fixture Unified School District Board Member',
          placeholder: false,
          seat_count_known: true,
        },
      ],
      [
        'ca-arvin-csd-director',
        { title: 'Arvin Community Services District Director', placeholder: true },
      ],
      [
        'ca-dixon-city-city-council-1',
        { title: 'Dixon City Council District 1', placeholder: false },
      ],
    ]);

    const rows = [
      ...cedaSchoolWinnerRows(
        [
          winner({
            county: 'ALAMEDA',
            office: 'Fixture Unified',
            seat: '2',
            fullName: 'Jordan Rivera',
          }),
          winner({
            county: 'ALAMEDA',
            office: 'Alameda County Office of Education',
            seat: '1',
            fullName: 'Morgan Cho',
            firstName: 'Morgan',
            lastName: 'Cho',
            isCountyBoardOfEducation: true,
          }),
        ],
        '2026-12-27',
      ).rows,
      ...cedaCountyCsdWinnerRows(
        [
          winner({
            book: 'county',
            county: 'KERN',
            office: 'DIRECTOR, Arvin CSD',
            seat: null,
            termEnd: '2028-12-01',
            fullName: 'Maria Cruz',
            firstName: 'Maria',
            lastName: 'Cruz',
            isCommunityServicesDistrict: true,
          }),
        ],
        '2026-12-27',
      ).rows,
      ...cedaCityCouncilDistrictRows(
        [
          winner({
            book: 'city',
            county: 'SOLANO',
            city: 'Dixon',
            office: 'CITY COUNCIL',
            seat: '1',
            termEnd: '2028-12-01',
            fullName: 'Alexandria Morales',
            firstName: 'Alexandria',
            lastName: 'Morales',
          }),
        ],
        '2026-12-27',
      ).rows,
      directoryRow({
        directory: CA_ROSTER.key,
        unit: { state: 'CA', name: 'Dixon', kind: 'city', county: 'Solano' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat: null,
        holder: holderName('Alex Morales'),
        sourceUrl: 'https://admin.cdn.sos.ca.gov/ca-roster/2026/cities-towns.pdf',
        quote: 'City Council: Alex Morales',
        readOn: '2026-12-27',
      }),
    ]
      .map(directoryHolderOf)
      .filter((r) => r !== null);

    const placed = placeDirectoryRows({
      rows,
      units,
      offices,
      refs,
      records,
      outcomes: {
        'ca-ceda-2024-winners': 'ok',
        'ca-roster': 'ok',
      },
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.counts['ca_roster_city_seats_enriched']).toBe(1);
    expect(placed.holdings.map((h) => [h.directory, h.officeKey, h.name, h.termEnd])).toEqual([
      [
        'ca-ceda-2024-winners',
        'ca-fixture-unified-school-district-board',
        'Jordan Rivera',
        '2028-12-08',
      ],
      [
        'ca-ceda-2024-winners',
        'ca-alameda-county-board-of-education-member',
        'Morgan Cho',
        '2028-12-08',
      ],
      ['ca-ceda-2024-winners', 'ca-arvin-csd-director', 'Maria Cruz', '2028-12-01'],
      ['ca-roster', 'ca-dixon-city-city-council-1', 'Alex Morales', null],
    ]);
  });
});
