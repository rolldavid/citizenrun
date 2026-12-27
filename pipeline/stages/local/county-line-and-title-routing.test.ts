import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { parseCivicPlusDirectoryHtml } from '../../sources/civicplus-directory.ts';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import { directoryHolderOf, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import { placeMember } from './bodies.ts';
import type { BodyOffice } from './bodies.ts';
import { areCountiesAdjacentOrSame, countyGeoidsFor } from './county-adjacency.ts';
import {
  classifyDirectoryRole,
  isNationalPresidentRow,
  matchDirectoryUnit,
} from './directory-match.ts';
import type { DirectoryUnitRef } from './directory-match.ts';

function unitFixture(
  sourceKey: string,
  state: string,
  kind: BJurisdiction['kind'],
  name: string,
): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: sourceKey,
    state,
    kind,
    name,
    parent_key: null,
    census_id: sourceKey.startsWith('census:') ? sourceKey.slice(7) : null,
    census_active: true,
    timezone: 'America/Chicago',
    website: 'https://fixture.example.gov/',
    population: null,
    budget_cents: null,
    budget_year: null,
    label_lng: -88.0,
    label_lat: 41.0,
    field_meta: {},
  });
}

type OfficeRec = Pick<BOffice, 'title' | 'placeholder'> & {
  readonly slug: string;
  readonly office_type_id: BOffice['office_type_id'];
  readonly district_key: string;
  readonly seats: number;
  readonly body_size: number;
  readonly partisan: boolean;
};

function officeRecord(
  slug: string,
  title: string,
  officeTypeId: BOffice['office_type_id'],
  seats: number,
): OfficeRec {
  return {
    slug,
    title,
    office_type_id: officeTypeId,
    district_key: 'tiger:place:0000001',
    seats,
    body_size: seats,
    placeholder: false,
    partisan: false,
  };
}

describe('county-line neighbor lookup and written-name guards', () => {
  it('loads verified Census 2025 county adjacency including Otter Tail MN and CT planning regions', () => {
    expect(countyGeoidsFor('MN', 'Otter Tail County')).toEqual(['27111']);
    expect(countyGeoidsFor('MN', 'Todd County')).toEqual(['27153']);
    expect(countyGeoidsFor('CT', 'Capitol Planning Region')).toEqual(['09110']);
    expect(countyGeoidsFor('CT', 'Hartford County')).toEqual(['09003']);
    expect(areCountiesAdjacentOrSame('22015', '22017')).toBe(true); // Bossier <-> Caddo LA
    expect(areCountiesAdjacentOrSame('12071', '12079')).toBe(false); // Lee <-> Madison FL
  });

  it('accepts unique county-line places in adjacent counties across OH, MI, IL, WI, LA, WY, and misspelled CA counties', () => {
    const units: readonly DirectoryUnitRef[] = [
      // Ohio: Westerville straddles Delaware and Franklin Counties (neighbors)
      { source_key: 'census:390041', kind: 'county', name: 'Delaware County', state: 'OH' },
      { source_key: 'census:390049', kind: 'county', name: 'Franklin County', state: 'OH' },
      {
        source_key: 'census:391001',
        kind: 'city',
        name: 'Westerville city',
        state: 'OH',
        county: 'Franklin County',
      },
      // Michigan: Northville straddles Oakland and Wayne Counties (neighbors)
      { source_key: 'census:260125', kind: 'county', name: 'Oakland County', state: 'MI' },
      { source_key: 'census:260163', kind: 'county', name: 'Wayne County', state: 'MI' },
      {
        source_key: 'census:261001',
        kind: 'city',
        name: 'Northville city',
        state: 'MI',
        county: 'Wayne County',
      },
      // Illinois: Elgin straddles Cook and Kane Counties (neighbors)
      { source_key: 'census:170031', kind: 'county', name: 'Cook County', state: 'IL' },
      { source_key: 'census:170089', kind: 'county', name: 'Kane County', state: 'IL' },
      {
        source_key: 'census:171001',
        kind: 'city',
        name: 'Elgin city',
        state: 'IL',
        county: 'Kane County',
      },
      // Wisconsin: Watertown straddles Dodge and Jefferson Counties (neighbors)
      { source_key: 'census:550027', kind: 'county', name: 'Dodge County', state: 'WI' },
      { source_key: 'census:550055', kind: 'county', name: 'Jefferson County', state: 'WI' },
      {
        source_key: 'census:551001',
        kind: 'city',
        name: 'Watertown city',
        state: 'WI',
        county: 'Jefferson County',
      },
      // Louisiana: Shreveport straddles Bossier and Caddo Parishes (neighbors)
      { source_key: 'census:220015', kind: 'county', name: 'Bossier Parish', state: 'LA' },
      { source_key: 'census:220017', kind: 'county', name: 'Caddo Parish', state: 'LA' },
      {
        source_key: 'census:221001',
        kind: 'city',
        name: 'Shreveport city',
        state: 'LA',
        county: 'Caddo Parish',
      },
      // California: misspelled county name (`Tualre`) resolves unique statewide city
      { source_key: 'census:060107', kind: 'county', name: 'Tulare County', state: 'CA' },
      {
        source_key: 'census:061001',
        kind: 'city',
        name: 'Lindsay city',
        state: 'CA',
        county: 'Tulare County',
      },
      // Wyoming: multi-county cell (`Big Horn, Park`)
      { source_key: 'census:560003', kind: 'county', name: 'Big Horn County', state: 'WY' },
      { source_key: 'census:560029', kind: 'county', name: 'Park County', state: 'WY' },
      {
        source_key: 'census:561001',
        kind: 'city',
        name: 'Frannie town',
        state: 'WY',
        county: 'Big Horn County',
      },
    ];

    expect(
      matchDirectoryUnit(
        { unit_name: 'Westerville', unit_kind: 'city', unit_county: 'Delaware' },
        units.filter((u) => u.state === 'OH'),
      ),
    ).toBe('census:391001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Northville', unit_kind: 'city', unit_county: 'Oakland' },
        units.filter((u) => u.state === 'MI'),
      ),
    ).toBe('census:261001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Elgin', unit_kind: 'city', unit_county: 'Cook' },
        units.filter((u) => u.state === 'IL'),
      ),
    ).toBe('census:171001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Watertown', unit_kind: 'city', unit_county: 'Dodge' },
        units.filter((u) => u.state === 'WI'),
      ),
    ).toBe('census:551001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Shreveport', unit_kind: 'city', unit_county: 'Bossier' },
        units.filter((u) => u.state === 'LA'),
      ),
    ).toBe('census:221001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Lindsay', unit_kind: 'city', unit_county: 'Tualre' },
        units.filter((u) => u.state === 'CA'),
      ),
    ).toBe('census:061001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Frannie', unit_kind: 'town', unit_county: 'Big Horn, Park' },
        units.filter((u) => u.state === 'WY'),
      ),
    ).toBe('census:561001');
  });

  it('refuses non-neighbor matches (Lee FL -> Madison FL) and written-name mismatches (Orange -> Orange City)', () => {
    const flUnits: readonly DirectoryUnitRef[] = [
      { source_key: 'census:120071', kind: 'county', name: 'Lee County', state: 'FL' },
      { source_key: 'census:120079', kind: 'county', name: 'Madison County', state: 'FL' },
      {
        source_key: 'census:121001',
        kind: 'city',
        name: 'Lee town',
        state: 'FL',
        county: 'Madison County',
      },
      { source_key: 'census:120095', kind: 'county', name: 'Orange County', state: 'FL' },
      { source_key: 'census:120127', kind: 'county', name: 'Volusia County', state: 'FL' },
      {
        source_key: 'census:121002',
        kind: 'city',
        name: 'Orange City city',
        state: 'FL',
        county: 'Volusia County',
      },
    ];

    // Lee County and Madison County FL are NOT neighbors: must NEVER match.
    expect(
      matchDirectoryUnit({ unit_name: 'Lee', unit_kind: 'town', unit_county: 'Lee' }, flUnits),
    ).toBeNull();
    // Orange County and Volusia County FL ARE neighbors, but `Orange` != `Orange City`.
    expect(
      matchDirectoryUnit(
        { unit_name: 'Orange', unit_kind: 'city', unit_county: 'Orange' },
        flUnits,
      ),
    ).toBeNull();
  });

  it('holds an overfull council listing 10 names on 5 seats instead of seating any of them', () => {
    const unit = unitFixture('census:229001', 'LA', 'city', 'Lafayette city');
    const slug = 'la-lafayette-city-council';
    const council: BodyOffice = {
      slug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-council',
      seats: 5,
      label: null,
    };
    const records = new Map<string, OfficeRec>([
      [slug, officeRecord(slug, 'Lafayette City Council', 'city-council', 5)],
    ]);
    const names = [
      'Alice Landry',
      'Brian Broussard',
      'Clara Hebert',
      'David Thibodeaux',
      'Elena Fontenot',
      'Frank Guidry',
      'Grace Boudreaux',
      'Henry Mouton',
      'Irene Richard',
      'Jacob Comeaux',
    ];
    const rows = names.map((fullName) => {
      const parsed = holderName(fullName);
      if (parsed === null) throw new Error(`bad name ${fullName}`);
      const row = directoryRow({
        directory: 'la-sos-local-officials',
        unit: { state: 'LA', name: 'Lafayette', kind: 'city', county: null },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        holder: parsed,
        selection: 'elected',
        sourceUrl: 'https://voterportal.sos.la.gov/electedofficials',
        quote: `Lafayette | Council Member | ${fullName}`,
        readOn: '2026-12-27',
      });
      const holder = directoryHolderOf(row);
      if (holder === null) throw new Error(`bad holder ${fullName}`);
      return holder;
    });

    const placed = placeDirectoryRows({
      rows,
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });
    expect(placed.holdings).toHaveLength(10);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 5]]),
      holdings: placed.holdings,
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(0);
    expect(merged.listed.filter((entry) => entry.reason === 'over_seats')).toHaveLength(10);
  });
});

describe('district name normalization preserving every printed number', () => {
  it('strips K-12, administrative codes behind SD, and bracketed qualifiers while preserving numbers', () => {
    const waSchools: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:530001',
        kind: 'school_district',
        name: 'Central Valley School District',
        state: 'WA',
      },
      {
        source_key: 'census:530002',
        kind: 'school_district',
        name: 'Valley School District',
        state: 'WA',
      },
      {
        source_key: 'census:530003',
        kind: 'school_district',
        name: 'Newport School District',
        state: 'WA',
      },
      {
        source_key: 'census:530004',
        kind: 'school_district',
        name: 'Clover Park School District',
        state: 'WA',
      },
      {
        source_key: 'census:530005',
        kind: 'school_district',
        name: 'East Valley School District (Yakima)',
        state: 'WA',
      },
      {
        source_key: 'census:530006',
        kind: 'school_district',
        name: 'East Valley School District (Spokane)',
        state: 'WA',
      },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Central Valley SD 356', unit_kind: 'school_district' },
        waSchools,
      ),
    ).toBe('census:530001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Newport SD J56-415', unit_kind: 'school_district' },
        waSchools,
      ),
    ).toBe('census:530003');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Clover Pk SD 400', unit_kind: 'school_district' },
        waSchools,
      ),
    ).toBe('census:530004');
    // Ambiguous East Valley (Yakima vs Spokane) must be refused.
    expect(
      matchDirectoryUnit(
        { unit_name: 'East Valley SD 90', unit_kind: 'school_district' },
        waSchools,
      ),
    ).toBeNull();

    // K-12 stripped for Montana school districts.
    const mtSchools: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:300001',
        kind: 'school_district',
        name: 'Hamilton K-12 Schools',
        state: 'MT',
      },
      {
        source_key: 'census:300002',
        kind: 'school_district',
        name: 'Helena Public Schools',
        state: 'MT',
      },
    ];
    expect(
      matchDirectoryUnit({ unit_name: 'Hamilton', unit_kind: 'school_district' }, mtSchools),
    ).toBe('census:300001');

    // Bracketed second name and Urban CDP alias.
    const aliases: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:060001',
        kind: 'city',
        name: 'El Paso de Robles (Paso Robles) city',
        state: 'CA',
        county: 'San Luis Obispo County',
      },
      { source_key: 'census:150001', kind: 'city', name: 'Urban Honolulu CDP', state: 'HI' },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Paso Robles', unit_kind: 'city', unit_county: 'San Luis Obispo' },
        aliases,
      ),
    ).toBe('census:060001');
    expect(
      matchDirectoryUnit(
        { unit_name: 'Honolulu', unit_kind: 'city', unit_county: 'Honolulu' },
        aliases,
      ),
    ).toBe('census:150001');
  });

  it('refuses Port of Grant Co Dist 03 against Grant County Port District/port of Warden by preserving printed numbers', () => {
    const waPorts: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:539901',
        kind: 'special_district',
        name: 'Grant County Port District/port of Warden',
        state: 'WA',
        county: 'Grant County',
      },
    ];
    expect(
      matchDirectoryUnit(
        { unit_name: 'Port of Grant Co Dist 03', unit_kind: 'special_district' },
        waPorts,
      ),
    ).toBeNull();
  });
});

describe('Village President routing, Council President guard, national President guard, and ward-city at-large guard', () => {
  it('routes CivicPlus Village President to the president/mayor office and keeps Council President on council', () => {
    const unit = unitFixture('census:170099', 'IL', 'city', 'Elburn village');
    const presidentSlug = 'il-elburn-village-president';
    const boardSlug = 'il-elburn-village-board-of-trustees';
    const offices: readonly BodyOffice[] = [
      {
        slug: presidentSlug,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'mayor',
        seats: 1,
        label: null,
        title: 'Elburn village President',
      },
      {
        slug: boardSlug,
        jurisdictionKey: unit.source_key,
        officeTypeId: 'city-council',
        seats: 6,
        label: null,
        title: 'Elburn village Board of Trustees',
      },
    ];
    const records = new Map<string, OfficeRec>([
      [presidentSlug, officeRecord(presidentSlug, 'Elburn village President', 'mayor', 1)],
      [boardSlug, officeRecord(boardSlug, 'Elburn village Board of Trustees', 'city-council', 6)],
    ]);

    const html = `<div id="nav-people"><ul>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=1">Jeffrey Walter</a>
        <div class="d-sm-block d-none">Village President</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">Village Board</a></li></ul>
      </li>
      <li class="list-group-item">
        <a href="/m/directory/employee?eid=2">Patricia Schuberg</a>
        <div class="d-sm-block d-none">Village Trustee</div>
        <ul class="departments"><li><a href="/m/directory/department?did=1">Village Board</a></li></ul>
      </li>
    </ul></div>`;

    const parsed = parseCivicPlusDirectoryHtml(html, {
      sourceUrl: 'https://www.elburn.gov/m/directory',
      readOn: '2026-12-27',
      unit: { state: 'IL', name: 'Elburn', kind: 'village', county: null },
    });
    const holders = parsed.rows
      .map((row) => directoryHolderOf(row))
      .filter((h): h is NonNullable<typeof h> => h !== null);

    const placed = placeDirectoryRows({
      rows: holders,
      units: [unit],
      offices,
      records,
      checkedAt: '2026-12-27T12:00:00.000Z',
      today: '2026-12-27',
    });

    expect(placed.holdings.map((h) => [h.name, h.officeKey])).toEqual([
      ['Jeffrey Walter', presidentSlug],
      ['Patricia Schuberg', boardSlug],
    ]);

    // Also routes Village President to mayor even when a non-CivicPlus directory sets body_name.
    expect(
      classifyDirectoryRole(
        { office_title: 'Village President', body_name: 'Board of Trustees', role: null },
        'city',
      ),
    ).toBe('mayor');
    // Council President is NEVER a mayor.
    expect(
      classifyDirectoryRole(
        { office_title: 'Council President', body_name: null, role: null },
        'city',
      ),
    ).toBe('member');
    expect(
      classifyDirectoryRole(
        { office_title: 'President of the Town Council', body_name: null, role: null },
        'city',
      ),
    ).toBe('member');
    // National President on a county row (e.g., Duval/Jacksonville) is NEVER a local mayor.
    expect(isNationalPresidentRow({ unit_kind: 'county', office_title: 'President' })).toBe(true);
    expect(
      classifyDirectoryRole(
        { unit_kind: 'county', office_title: 'President', body_name: null, role: null },
        'city',
      ),
    ).toBeNull();
  });

  it('refuses to place an unwarded council member onto the at-large office of a ward city', () => {
    const defianceOffices: readonly BodyOffice[] = [
      {
        slug: 'oh-defiance-city-council-ward-1',
        jurisdictionKey: 'census:390391',
        officeTypeId: 'city-council',
        seats: 1,
        label: 'Ward 1',
        title: 'Defiance city Council, Ward 1',
      },
      {
        slug: 'oh-defiance-city-council-ward-2',
        jurisdictionKey: 'census:390391',
        officeTypeId: 'city-council',
        seats: 1,
        label: 'Ward 2',
        title: 'Defiance city Council, Ward 2',
      },
      {
        slug: 'oh-defiance-city-council-at-large',
        jurisdictionKey: 'census:390391',
        officeTypeId: 'city-council',
        seats: 3,
        label: 'At-Large',
        title: 'Defiance city Council, At-Large',
      },
    ];

    // Unwarded member with title `City Councilmember` must NOT land on the At-Large office.
    expect(
      placeMember(
        { role: 'member', seat: null, title: 'City Councilmember' },
        defianceOffices,
        defianceOffices,
      ),
    ).toEqual({ listed: 'seat_unknown' });

    // Explicit `At-Large` seat still lands cleanly on the At-Large office.
    expect(
      placeMember(
        { role: 'member', seat: 'At-Large', title: 'City Councilmember' },
        defianceOffices,
        defianceOffices,
      ),
    ).toEqual({ slug: 'oh-defiance-city-council-at-large', seat: 'At-Large' });

    // Explicit `Ward 1` still lands cleanly on Ward 1.
    expect(
      placeMember(
        { role: 'member', seat: 'Ward 1', title: 'City Councilmember' },
        defianceOffices,
        defianceOffices,
      ),
    ).toEqual({ slug: 'oh-defiance-city-council-ward-1', seat: 'Ward 1' });
  });
});
