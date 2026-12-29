import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  IL_COOK_CLERK_OFFICIALS,
  IL_COOK_CLERK_OFFICIALS_URL,
  parseIlCookClerkOfficialsWithStats,
} from '../../sources/state-local-rosters/il-cook-clerk.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { directoryHolderOf, placeDirectoryRows } from '../s09-local.ts';
import { ilCookClerkSeats } from './il-cook-clerk.ts';
import type { DirectoryHolder } from './state.ts';

function unit(sourceKey: string, kind: BJurisdiction['kind'], name: string): BJurisdiction {
  return {
    source_key: sourceKey,
    state: 'IL',
    kind,
    name,
    census_active: true,
  } as unknown as BJurisdiction;
}

function refRow(
  slug: string,
  unitKey: string,
  kind: BJurisdiction['kind'],
  countyGeoid: string,
  officeTypeId: string,
  templateKey: string | null,
  seats: number,
  staggerFirst?: number,
): OfficeRefRow {
  return {
    slug,
    jurisdiction_key: unitKey,
    jurisdiction_kind: kind,
    county_geoid: countyGeoid,
    district_key: `test:${unitKey}`,
    office_type_id: officeTypeId,
    template_key: templateKey,
    origin: 's04-expand',
    seats,
    template_seats: seats,
    body_size: seats,
    term_years: 4,
    schedule: kind === 'township' ? 'il_township' : 'il_consolidated',
    track_set: 'il_consolidated_nonpartisan',
    party: null,
    stagger_group: null,
    stagger:
      staggerFirst === undefined ? [] : [{ group: 'A', seats: 1, every: 4, first: staggerFirst }],
    elected_in_part: false,
  } as unknown as OfficeRefRow;
}

function officeRecord(
  title: string,
  unitKey: string,
): Pick<BOffice, 'title' | 'placeholder' | 'district_key'> {
  return { title, placeholder: false, district_key: `test:${unitKey}` };
}

function holdersFromOfficials(officials: readonly Record<string, unknown>[]): DirectoryHolder[] {
  const parsed = parseIlCookClerkOfficialsWithStats(
    JSON.stringify({ Status: false, Message: null, Officials: officials }),
    { sourceUrl: IL_COOK_CLERK_OFFICIALS_URL, readOn: '2026-12-27' },
  );
  return parsed.rows
    .map((row) => directoryHolderOf(row))
    .filter((holder): holder is DirectoryHolder => holder !== null);
}

describe('Cook County Clerk JSON placement helper (ilCookClerkSeats + placeDirectoryRows)', () => {
  it('places staggered two-seat wards, partial boards, townships inside Cook only, parks, libraries, and schools', () => {
    const units: BJurisdiction[] = [
      unit('census:225779', 'city', 'Stickney village'),
      unit('census:162229', 'city', 'Arlington Heights village'),
      unit('census:194723', 'city', 'Countryside city'),
      unit('census:207782', 'city', 'Palatine village'),
      unit('census:162819', 'township', 'Hanover township'),
      unit('census:999001', 'township', 'Hanover township'), // Jo Daviess County namesake
      unit('census:145619', 'special_district', 'Bedford Park District'),
      unit('census:206314', 'special_district', 'Alsip Merrionette Park Library District'),
      unit('census:190018', 'special_district', 'Niles-maine District Library'),
      unit('census:145680', 'special_district', 'Elmhurst Park District'), // DuPage collar county
      unit('census:178780', 'school_district', 'Burnham School District 154-5'),
      unit('census:178820', 'school_district', 'Elmhurst School District 205'),
      unit('census:178821', 'school_district', 'Thornton Township High School District 205'),
    ];

    const refs: OfficeRefRow[] = [
      refRow(
        'il-stickney-village-board-of-trustees',
        'census:225779',
        'city',
        '17031',
        'city-council',
        'village-trustees',
        6,
      ),
      refRow(
        'il-arlington-heights-village-board-of-trustees',
        'census:162229',
        'city',
        '17031',
        'city-council',
        'village-trustees',
        6,
      ),
      refRow(
        'il-countryside-city-alderperson-ward-1',
        'census:194723',
        'city',
        '17031',
        'city-council',
        'city-alderperson',
        1,
        2029,
      ),
      refRow(
        'il-countryside-city-alderperson-ward-1-2',
        'census:194723',
        'city',
        '17031',
        'city-council',
        'city-alderperson',
        1,
        2027,
      ),
      refRow(
        'il-palatine-village-board-of-trustees',
        'census:207782',
        'city',
        '17031',
        'city-council',
        'village-trustees',
        6,
      ),
      refRow(
        'il-hanover-township-cook-supervisor',
        'census:162819',
        'township',
        '17031',
        'township-board',
        'township-supervisor',
        1,
      ),
      refRow(
        'il-hanover-township-cook-assessor',
        'census:162819',
        'township',
        '17031',
        'county-assessor',
        'township-assessor',
        1,
      ),
      refRow(
        'il-hanover-township-jodaviess-supervisor',
        'census:999001',
        'township',
        '17085',
        'township-board',
        'township-supervisor',
        1,
      ),
      refRow(
        'il-bedford-park-district-board-of-commissioners',
        'census:145619',
        'special_district',
        '17031',
        'special-district-other',
        'park-commissioners',
        5,
      ),
      refRow(
        'il-alsip-merrionette-park-library-district-board-of-trustees',
        'census:206314',
        'special_district',
        '17031',
        'special-district-other',
        'library-trustees',
        7,
      ),
      refRow(
        'il-niles-maine-district-library-board-of-trustees',
        'census:190018',
        'special_district',
        '17031',
        'special-district-other',
        'library-trustees',
        7,
      ),
      refRow(
        'il-elmhurst-park-district-board-of-commissioners',
        'census:145680',
        'special_district',
        '17043',
        'special-district-other',
        'park-commissioners',
        5,
      ),
      refRow(
        'il-burnham-school-district-154-5-board-of-education',
        'census:178780',
        'school_district',
        '17031',
        'school-board',
        'board-of-education',
        7,
      ),
      refRow(
        'il-elmhurst-school-district-205-board-of-education',
        'census:178820',
        'school_district',
        '17043',
        'school-board',
        'board-of-education',
        7,
      ),
      refRow(
        'il-thornton-township-high-school-district-205-board-of-education',
        'census:178821',
        'school_district',
        '17031',
        'school-board',
        'board-of-education',
        7,
      ),
    ];

    const records = new Map<string, Pick<BOffice, 'title' | 'placeholder' | 'district_key'>>([
      [
        'il-stickney-village-board-of-trustees',
        officeRecord('Stickney village Board of Trustees', 'census:225779'),
      ],
      [
        'il-arlington-heights-village-board-of-trustees',
        officeRecord('Arlington Heights village Board of Trustees', 'census:162229'),
      ],
      [
        'il-countryside-city-alderperson-ward-1',
        officeRecord('Countryside city Alderperson, Ward 1', 'census:194723'),
      ],
      [
        'il-countryside-city-alderperson-ward-1-2',
        officeRecord('Countryside city Alderperson, Ward 1', 'census:194723'),
      ],
      [
        'il-palatine-village-board-of-trustees',
        officeRecord('Palatine village Board of Trustees', 'census:207782'),
      ],
      [
        'il-hanover-township-cook-supervisor',
        officeRecord('Hanover township Supervisor', 'census:162819'),
      ],
      [
        'il-hanover-township-cook-assessor',
        officeRecord('Hanover township Assessor', 'census:162819'),
      ],
      [
        'il-hanover-township-jodaviess-supervisor',
        officeRecord('Hanover township Supervisor', 'census:999001'),
      ],
      [
        'il-bedford-park-district-board-of-commissioners',
        officeRecord('Bedford Park District Board of Commissioners', 'census:145619'),
      ],
      [
        'il-alsip-merrionette-park-library-district-board-of-trustees',
        officeRecord('Alsip Merrionette Park Library District Board of Trustees', 'census:206314'),
      ],
      [
        'il-niles-maine-district-library-board-of-trustees',
        officeRecord('Niles-maine District Library Board of Trustees', 'census:190018'),
      ],
      [
        'il-elmhurst-park-district-board-of-commissioners',
        officeRecord('Elmhurst Park District Board of Commissioners', 'census:145680'),
      ],
      [
        'il-burnham-school-district-154-5-board-of-education',
        officeRecord('Burnham School District 154-5 Board of Education', 'census:178780'),
      ],
      [
        'il-elmhurst-school-district-205-board-of-education',
        officeRecord('Elmhurst School District 205 Board of Education', 'census:178820'),
      ],
      [
        'il-thornton-township-high-school-district-205-board-of-education',
        officeRecord(
          'Thornton Township High School District 205 Board of Education',
          'census:178821',
        ),
      ],
    ]);

    const holders = holdersFromOfficials([
      // Partial 5-of-6 board in Stickney MUST load cleanly
      ...['Alex', 'Blair', 'Casey', 'Devon', 'Ellis'].map((first, i) => ({
        Office: 'Trustee',
        Jurisdiction: 'Village of Stickney',
        FirstName: first,
        LastName: 'Stickney',
        ElectionId: i < 2 ? '040423' : '040125',
        Term: 4,
      })),
      // Overfull 7-of-6 board in Arlington Heights MUST be refused fail-closed
      ...['Alex', 'Blair', 'Casey', 'Devon', 'Ellis', 'Finley', 'Gray'].map((first) => ({
        Office: 'Trustee',
        Jurisdiction: 'Village of Arlington Heights',
        FirstName: first,
        LastName: 'Overfull',
        ElectionId: '040125',
        Term: 4,
      })),
      // Staggered two-seat city ward in Countryside
      {
        Office: 'Alderperson',
        Jurisdiction: 'City of Countryside, Ward 1',
        FirstName: 'Taylor',
        LastName: 'Twentynine',
        ElectionId: '040125',
        Term: 4,
      },
      {
        Office: 'Alderperson',
        Jurisdiction: 'City of Countryside, Ward 1',
        FirstName: 'Jordan',
        LastName: 'Twentyseven',
        ElectionId: '040423',
        Term: 4,
      },
      // Village ward council members falling back cleanly to 6-seat Village Board
      {
        Office: 'Council Member',
        Jurisdiction: 'Village of Palatine, Ward 1',
        FirstName: 'Riley',
        LastName: 'PalatineOne',
        ElectionId: '040125',
        Term: 4,
      },
      {
        Office: 'Council Member',
        Jurisdiction: 'Village of Palatine, Ward 2',
        FirstName: 'Quinn',
        LastName: 'PalatineTwo',
        ElectionId: '040423',
        Term: 4,
      },
      // Township inside Cook only (must not touch Jo Daviess namesake)
      {
        Office: 'Supervisor',
        Jurisdiction: 'Hanover Township',
        FirstName: 'Avery',
        LastName: 'CookSup',
        ElectionId: '040125',
        Term: 4,
      },
      {
        Office: 'Assessor',
        Jurisdiction: 'Hanover Township',
        FirstName: 'Skyler',
        LastName: 'CookAssessor',
        ElectionId: '040125',
        Term: 4,
      },
      // Park districts (Bedford Park Park District normalization + DuPage collar fallback)
      {
        Office: 'President',
        Jurisdiction: 'Bedford Park Park District',
        FirstName: 'Jamie',
        LastName: 'ParkPres',
        ElectionId: '040423',
        Term: 4,
      },
      {
        Office: 'Commissioner',
        Jurisdiction: 'Elmhurst Park District',
        FirstName: 'Rowan',
        LastName: 'CollarPark',
        ElectionId: '040125',
        Term: 4,
      },
      // Library districts (Alsip-Merrionette Park + Niles-Maine)
      {
        Office: 'President',
        Jurisdiction: 'Alsip-Merrionette Park Public Library District',
        FirstName: 'Finley',
        LastName: 'LibPres',
        ElectionId: '040125',
        Term: 6,
      },
      {
        Office: 'Trustee',
        Jurisdiction: 'Niles-Maine District Library',
        FirstName: 'Harper',
        LastName: 'NilesLib',
        ElectionId: '040621',
        Term: 6,
      },
      // School districts (fractional 154 1/2 + shared #205 disambiguation)
      {
        Office: 'Board Member',
        Jurisdiction: 'Burnham School District 154 1/2',
        FirstName: 'Logan',
        LastName: 'BurnhamSch',
        ElectionId: '040423',
        Term: 4,
      },
      {
        Office: 'Board Member',
        Jurisdiction: 'Elmhurst Community Unit School District 205',
        FirstName: 'Peyton',
        LastName: 'ElmhurstSch',
        ElectionId: '040125',
        Term: 4,
      },
      {
        Office: 'President',
        Jurisdiction: 'Thornton Township High School District 205',
        FirstName: 'Reese',
        LastName: 'ThorntonSch',
        ElectionId: '040423',
        Term: 4,
      },
    ]);

    const placed = ilCookClerkSeats({
      rows: holders,
      units,
      refs,
      records,
      today: '2026-12-27',
    });

    const byName = new Map([...placed.entries()].map(([h, t]) => [h.name, t.slug]));
    // Stickney partial 5-of-6 placed; Arlington Heights overfull 7-of-6 refused.
    expect(
      [...placed.values()].filter((t) => t.slug === 'il-stickney-village-board-of-trustees'),
    ).toHaveLength(5);
    expect(
      [...placed.values()].filter(
        (t) => t.slug === 'il-arlington-heights-village-board-of-trustees',
      ),
    ).toHaveLength(0);

    // Countryside Ward 1 staggered halves matched accurately.
    expect(byName.get('Taylor Twentynine')).toBe('il-countryside-city-alderperson-ward-1');
    expect(byName.get('Jordan Twentyseven')).toBe('il-countryside-city-alderperson-ward-1-2');

    // Palatine ward council members placed cleanly onto Village Board.
    expect(byName.get('Riley PalatineOne')).toBe('il-palatine-village-board-of-trustees');
    expect(byName.get('Quinn PalatineTwo')).toBe('il-palatine-village-board-of-trustees');

    // Hanover Township placed strictly on Cook County (never Jo Daviess namesake).
    expect(byName.get('Avery CookSup')).toBe('il-hanover-township-cook-supervisor');
    expect(byName.get('Skyler CookAssessor')).toBe('il-hanover-township-cook-assessor');
    expect(
      [...placed.values()].some((t) => t.slug === 'il-hanover-township-jodaviess-supervisor'),
    ).toBe(false);

    // Parks, libraries, and schools placed cleanly.
    expect(byName.get('Jamie ParkPres')).toBe('il-bedford-park-district-board-of-commissioners');
    expect(byName.get('Rowan CollarPark')).toBe('il-elmhurst-park-district-board-of-commissioners');
    expect(byName.get('Finley LibPres')).toBe(
      'il-alsip-merrionette-park-library-district-board-of-trustees',
    );
    expect(byName.get('Harper NilesLib')).toBe('il-niles-maine-district-library-board-of-trustees');
    expect(byName.get('Logan BurnhamSch')).toBe(
      'il-burnham-school-district-154-5-board-of-education',
    );
    expect(byName.get('Peyton ElmhurstSch')).toBe(
      'il-elmhurst-school-district-205-board-of-education',
    );
    expect(byName.get('Reese ThorntonSch')).toBe(
      'il-thornton-township-high-school-district-205-board-of-education',
    );

    // Verify end-to-end placement through placeDirectoryRows preserves exact termEnd & null since.
    const out = placeDirectoryRows({
      rows: holders,
      units,
      offices: refs.map((r) => ({
        slug: r.slug,
        jurisdictionKey: r.jurisdiction_key,
        officeTypeId: r.office_type_id,
        seats: r.seats,
        label: null,
      })),
      refs,
      records,
      checkedAt: '2026-12-27T13:05:00.000Z',
      today: '2026-12-27',
      outcomes: { [IL_COOK_CLERK_OFFICIALS.key]: 'ok' },
    });

    const libHolding = out.holdings.find((h) => h.name === 'Finley LibPres');
    expect(libHolding?.officeKey).toBe(
      'il-alsip-merrionette-park-library-district-board-of-trustees',
    );
    expect(libHolding?.termEnd).toBe('2031-05-19');
    expect(libHolding?.since).toBeNull();
    expect(libHolding?.termEndProof).not.toBeNull();

    const assessorHolding = out.holdings.find((h) => h.name === 'Skyler CookAssessor');
    expect(assessorHolding?.termEnd).toBe('2030-01-01');
    expect(assessorHolding?.since).toBeNull();

    const palatineHolding = out.holdings.find((h) => h.name === 'Riley PalatineOne');
    expect(palatineHolding?.seatLabel).toBe('Ward 1');
    expect(palatineHolding?.termEnd).toBe('2029-06-30');
    expect(palatineHolding?.termEndProof?.confidence).toBe('low');
    expect(palatineHolding?.termEndProof?.rule_citation).toBe('65 ILCS 5/3.1-10-15');
  });

  it('refuses expired rows and village Library Trustee rows defense-in-depth', () => {
    const units: BJurisdiction[] = [
      unit('census:206314', 'special_district', 'Alsip Merrionette Park Library District'),
      unit('census:204269', 'city', 'Alsip village'),
    ];
    const refs: OfficeRefRow[] = [
      refRow(
        'il-alsip-merrionette-park-library-district-board-of-trustees',
        'census:206314',
        'special_district',
        '17031',
        'special-district-other',
        'library-trustees',
        7,
      ),
      refRow(
        'il-alsip-village-board-of-trustees',
        'census:204269',
        'city',
        '17031',
        'city-council',
        'village-trustees',
        6,
      ),
    ];
    const records = new Map<string, Pick<BOffice, 'title' | 'placeholder' | 'district_key'>>([
      [
        'il-alsip-merrionette-park-library-district-board-of-trustees',
        officeRecord('Alsip Merrionette Park Library District Board of Trustees', 'census:206314'),
      ],
      [
        'il-alsip-village-board-of-trustees',
        officeRecord('Alsip village Board of Trustees', 'census:204269'),
      ],
    ]);

    const injectedRows: DirectoryHolder[] = [
      {
        directory: IL_COOK_CLERK_OFFICIALS.key,
        unit_name: 'Alsip',
        unit_county: 'Cook',
        unit_kind: 'village',
        office_title: 'Library Trustee',
        body_name: 'Board of Trustees',
        seat: null,
        name: 'Morgan VillageLib',
        first: 'Morgan',
        middle: null,
        last: 'VillageLib',
        suffix: null,
        role: null,
        term_start: null,
        term_end: '2029-05-21',
        term_years: 4,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: IL_COOK_CLERK_OFFICIALS_URL,
        quote: 'Village of Alsip | Library Trustee | Morgan VillageLib',
        read_on: '2026-12-27',
      },
      {
        directory: IL_COOK_CLERK_OFFICIALS.key,
        unit_name: 'Alsip',
        unit_county: 'Cook',
        unit_kind: 'village',
        office_title: 'Trustee',
        body_name: 'Board of Trustees',
        seat: null,
        name: 'Casey Expired',
        first: 'Casey',
        middle: null,
        last: 'Expired',
        suffix: null,
        role: null,
        term_start: null,
        term_end: '2025-06-30',
        term_years: 2,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: IL_COOK_CLERK_OFFICIALS_URL,
        quote: 'Village of Alsip | Trustee | Casey Expired',
        read_on: '2026-12-27',
      },
    ];

    const placed = ilCookClerkSeats({
      rows: injectedRows,
      units,
      refs,
      records,
      today: '2026-12-27',
    });
    expect(placed.size).toBe(0);
  });

  it('guards null template_key on city-officer refs and pairs unstaggered two-office wards deterministically', () => {
    const units: BJurisdiction[] = [unit('census:204999', 'city', 'Oakridge city')];
    const refs: OfficeRefRow[] = [
      refRow('il-oakridge-city-clerk', 'census:204999', 'city', '17031', 'city-officer', null, 1),
      refRow(
        'il-oakridge-city-treasurer',
        'census:204999',
        'city',
        '17031',
        'city-officer',
        null,
        1,
      ),
      refRow(
        'il-oakridge-city-council-ward-2-a',
        'census:204999',
        'city',
        '17031',
        'city-council',
        'alderperson-ward-2-a',
        1,
      ),
      refRow(
        'il-oakridge-city-council-ward-2-b',
        'census:204999',
        'city',
        '17031',
        'city-council',
        'alderperson-ward-2-b',
        1,
      ),
    ];
    const records = new Map<string, Pick<BOffice, 'title' | 'placeholder' | 'district_key'>>([
      ['il-oakridge-city-clerk', officeRecord('Oakridge City Clerk', 'census:204999')],
      ['il-oakridge-city-treasurer', officeRecord('Oakridge City Treasurer', 'census:204999')],
      [
        'il-oakridge-city-council-ward-2-a',
        officeRecord('Oakridge City Council, Ward 2 (Seat A)', 'census:204999'),
      ],
      [
        'il-oakridge-city-council-ward-2-b',
        officeRecord('Oakridge City Council, Ward 2 (Seat B)', 'census:204999'),
      ],
    ]);

    const rows: DirectoryHolder[] = [
      {
        directory: IL_COOK_CLERK_OFFICIALS.key,
        unit_name: 'Oakridge',
        unit_county: 'Cook',
        unit_kind: 'city',
        office_title: 'Clerk',
        body_name: null,
        seat: null,
        name: 'Devon SampleClerk',
        first: 'Devon',
        middle: null,
        last: 'SampleClerk',
        suffix: null,
        role: null,
        term_start: null,
        term_end: '2029-06-30',
        term_years: 4,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: IL_COOK_CLERK_OFFICIALS_URL,
        quote: 'City of Oakridge | Clerk | Devon SampleClerk',
        read_on: '2026-12-27',
      },
      {
        directory: IL_COOK_CLERK_OFFICIALS.key,
        unit_name: 'Oakridge',
        unit_county: 'Cook',
        unit_kind: 'city',
        office_title: 'Alderperson',
        body_name: 'City Council',
        seat: 'Ward 2',
        name: 'Avery FirstAlder',
        first: 'Avery',
        middle: null,
        last: 'FirstAlder',
        suffix: null,
        role: null,
        term_start: null,
        term_end: '2027-06-30',
        term_years: 4,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: IL_COOK_CLERK_OFFICIALS_URL,
        quote: 'City of Oakridge | Alderperson Ward 2 | Avery FirstAlder',
        read_on: '2026-12-27',
      },
      {
        directory: IL_COOK_CLERK_OFFICIALS.key,
        unit_name: 'Oakridge',
        unit_county: 'Cook',
        unit_kind: 'city',
        office_title: 'Alderperson',
        body_name: 'City Council',
        seat: 'Ward 2',
        name: 'Jordan SecondAlder',
        first: 'Jordan',
        middle: null,
        last: 'SecondAlder',
        suffix: null,
        role: null,
        term_start: null,
        term_end: '2029-06-30',
        term_years: 4,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: IL_COOK_CLERK_OFFICIALS_URL,
        quote: 'City of Oakridge | Alderperson Ward 2 | Jordan SecondAlder',
        read_on: '2026-12-27',
      },
    ];

    const jordanKey = nameKey('Jordan', 'SecondAlder');
    expect(jordanKey).not.toBeNull();
    const placed = ilCookClerkSeats({
      rows,
      units,
      refs,
      records,
      today: '2026-12-27',
      existingHolderKeysByOffice: new Map([['il-oakridge-city-council-ward-2-a', jordanKey ?? '']]),
    });
    expect(placed.size).toBe(3);
    const slugByName = new Map([...placed.entries()].map(([r, t]) => [r.name, t.slug]));
    expect(slugByName.get('Devon SampleClerk')).toBe('il-oakridge-city-clerk');
    expect(slugByName.get('Jordan SecondAlder')).toBe('il-oakridge-city-council-ward-2-a');
    expect(slugByName.get('Avery FirstAlder')).toBe('il-oakridge-city-council-ward-2-b');
  });
});
