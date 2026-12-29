import { describe, expect, it } from 'vitest';
import type { BJurisdiction, BOffice, OfficeRefRow } from '@citizenrun/shared';
import { mergeRosterHolders, placeDirectoryRows, type RosterHolding } from '../s09-local.ts';
type DirectoryHolder = Parameters<typeof placeDirectoryRows>[0]['rows'][number];
import type { BodyOffice } from './bodies.ts';
import { matchDirectoryUnit, type DirectoryUnitRef } from './directory-match.ts';

function makeUnit(
  sourceKey: string,
  state: string,
  kind: BJurisdiction['kind'],
  name: string,
  parentKey: string | null = null,
): BJurisdiction {
  return {
    source_key: sourceKey,
    slug: sourceKey.replace(/[^a-z0-9]+/giu, '-').toLowerCase(),
    name,
    kind,
    state,
    parent_key: parentKey,
    website: null,
    population: null,
    geoid: null,
    field_meta: {},
  };
}

function makeOffice(
  slug: string,
  jurisdictionKey: string,
  officeTypeId: string,
  seats: number,
  label: string | null,
  title: string,
): BodyOffice {
  return {
    slug,
    jurisdictionKey,
    officeTypeId,
    seats,
    label,
    title,
    level: 'local',
    branch: 'legislative',
    placeholder: false,
  };
}

function makeRow(
  overrides: Partial<DirectoryHolder> & { readonly directory: string },
): DirectoryHolder {
  return {
    directory: overrides.directory,
    unit_kind: overrides.unit_kind ?? 'city',
    unit_name: overrides.unit_name ?? 'Sample City',
    unit_county: overrides.unit_county ?? null,
    office_title: 'office_title' in overrides ? (overrides.office_title ?? null) : 'Council Member',
    body_name: 'body_name' in overrides ? (overrides.body_name ?? null) : 'City Council',
    seat: 'seat' in overrides ? (overrides.seat ?? null) : null,
    role: overrides.role ?? null,
    name: overrides.name ?? 'Morgan Ellis',
    first: overrides.first ?? 'Morgan',
    middle: overrides.middle ?? null,
    last: overrides.last ?? 'Ellis',
    suffix: overrides.suffix ?? null,
    party: overrides.party ?? null,
    selection: overrides.selection ?? 'elected',
    term_start: 'term_start' in overrides ? (overrides.term_start ?? null) : null,
    term_end: 'term_end' in overrides ? (overrides.term_end ?? null) : '2029-01-01',
    as_of: overrides.as_of ?? '2026-12-20',
    read_on: overrides.read_on ?? '2026-12-29',
    source_url: overrides.source_url ?? 'https://example.invalid/roster',
    quote: overrides.quote ?? 'Official roster row',
    unit_site: null,
    body_page: null,
    body_size: null,
    term_years: null,
    meeting_schedule: null,
  };
}

describe('local directory seat-placement rules and soil-district aliases', () => {
  it('places Roman numerals (bounded by board size), alphanumeric labels, compound divisions, and word/ordinal seats', () => {
    const unit = makeUnit(
      'census:900001',
      'LA',
      'school_district',
      'Ascension Parish School Board',
    );
    const board = makeOffice(
      'la-ascension-school-board',
      unit.source_key,
      'school-board',
      7,
      null,
      'Ascension Parish School Board',
    );
    const records = new Map<string, Pick<BOffice, 'title' | 'placeholder'>>([
      [board.slug, { title: board.title ?? 'School Board', placeholder: false }],
    ]);

    const rows: DirectoryHolder[] = [
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'District IV',
        name: 'Elena Brooks',
        first: 'Elena',
        last: 'Brooks',
      }),
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'District V',
        name: 'Nolan Carter',
        first: 'Nolan',
        last: 'Carter',
      }),
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'District 4B',
        name: 'Priya Shah',
        first: 'Priya',
        last: 'Shah',
      }),
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'Ward 1 Division A',
        name: 'Gavin Reese',
        first: 'Gavin',
        last: 'Reese',
      }),
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'District One',
        name: 'Tessa Morgan',
        first: 'Tessa',
        last: 'Morgan',
      }),
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'First Ward',
        name: 'Caleb Hayes',
        first: 'Caleb',
        last: 'Hayes',
      }),
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: '2nd Ward',
        name: 'Devon Price',
        first: 'Devon',
        last: 'Price',
      }),
      // Roman numeral X (= 10) exceeds the 7-seat board size -> MUST NOT place!
      makeRow({
        directory: 'la-sos-local-officials',
        unit_kind: 'school_district',
        unit_name: 'Ascension Parish School Board',
        office_title: 'School Board Member',
        body_name: 'School Board',
        seat: 'District X',
        name: 'Over Bound',
        first: 'Over',
        last: 'Bound',
      }),
    ];

    const placed = placeDirectoryRows({
      rows,
      units: [unit],
      offices: [board],
      records,
      checkedAt: '2026-12-29T00:00:00Z',
      today: '2026-12-29',
    });

    expect(placed.holdings.map((h) => [h.name, h.seatLabel])).toEqual([
      ['Elena Brooks', 'District IV'],
      ['Nolan Carter', 'District V'],
      ['Priya Shah', 'District 4B'],
      ['Gavin Reese', 'Ward 1 Division A'],
      ['Tessa Morgan', 'District One'],
      ['Caleb Hayes', 'First Ward'],
      ['Devon Price', '2nd Ward'],
    ]);
    expect(placed.holdings.some((h) => h.name === 'Over Bound')).toBe(false);
  });

  it('places Illinois ward-pair alderpersons by term-end parity and holds rows with no printed year', () => {
    const unit = makeUnit('census:900002', 'IL', 'city', 'Sycamore City');
    const ward1A = makeOffice(
      'il-sycamore-alderperson-ward-1-a',
      unit.source_key,
      'city-council',
      1,
      'Ward 1',
      'Sycamore City Council, Ward 1',
    );
    const ward1B = makeOffice(
      'il-sycamore-alderperson-ward-1-b',
      unit.source_key,
      'city-council',
      1,
      'Ward 1',
      'Sycamore City Council, Ward 1',
    );
    const ward1ATemplate = ['city', 'alderpersons', 'ward', '1', 'a'].join('-');
    const ward1BTemplate = ['city', 'alderpersons', 'ward', '1', 'b'].join('-');
    const refs: OfficeRefRow[] = [
      {
        slug: ward1A.slug,
        jurisdiction_key: unit.source_key,
        office_type_id: 'city-council',
        seats: 1,
        county_geoid: '17037',
        template_key: ward1ATemplate,
      } as OfficeRefRow,
      {
        slug: ward1B.slug,
        jurisdiction_key: unit.source_key,
        office_type_id: 'city-council',
        seats: 1,
        county_geoid: '17037',
        template_key: ward1BTemplate,
      } as OfficeRefRow,
    ];

    const placed = placeDirectoryRows({
      rows: [
        makeRow({
          directory: 'il-dekalb-townships',
          unit_kind: 'city',
          unit_name: 'Sycamore',
          office_title: 'Alderperson',
          seat: 'Ward 1',
          term_end: '2029-05-01',
          name: 'Hannah Stone',
          first: 'Hannah',
          last: 'Stone',
        }),
        makeRow({
          directory: 'il-dekalb-townships',
          unit_kind: 'city',
          unit_name: 'Sycamore',
          office_title: 'Alderperson',
          seat: 'Ward 1',
          term_end: '2027-05-01',
          name: 'Lucas Grant',
          first: 'Lucas',
          last: 'Grant',
        }),
        // No year printed anywhere -> MUST be held, never guessed!
        makeRow({
          directory: 'il-dekalb-townships',
          unit_kind: 'city',
          unit_name: 'Sycamore',
          office_title: 'Alderperson',
          seat: 'Ward 1',
          term_end: null,
          quote: 'Sycamore | Alderperson | Ward 1 | Unyear Person',
          name: 'Unyear Person',
          first: 'Unyear',
          last: 'Person',
        }),
      ],
      units: [unit],
      offices: [ward1A, ward1B],
      refs,
      checkedAt: '2026-12-29T00:00:00Z',
      today: '2026-12-29',
    });

    expect(placed.holdings.map((h) => [h.name, h.officeKey])).toEqual([
      ['Hannah Stone', ward1A.slug],
      ['Lucas Grant', ward1B.slug],
    ]);
    expect(placed.holdings.some((h) => h.name === 'Unyear Person')).toBe(false);
  });

  it('uses printed office title when two single offices share a type (Chief of Police vs City Marshal)', () => {
    const unit = makeUnit('census:900003', 'LA', 'city', 'Crowley City');
    const chief = makeOffice(
      'la-crowley-chief-of-police',
      unit.source_key,
      'city-officer',
      1,
      null,
      'Crowley Chief of Police',
    );
    const marshal = makeOffice(
      'la-crowley-city-marshal',
      unit.source_key,
      'city-officer',
      1,
      null,
      'Crowley City Marshal',
    );

    const records = new Map<string, Pick<BOffice, 'title' | 'placeholder'>>([
      [chief.slug, { title: 'Crowley Chief of Police', placeholder: false }],
      [marshal.slug, { title: 'Crowley City Marshal', placeholder: false }],
    ]);

    const placed = placeDirectoryRows({
      rows: [
        makeRow({
          directory: 'la-sos-local-officials',
          unit_kind: 'city',
          unit_name: 'Crowley',
          office_title: 'Chief of Police',
          body_name: null,
          seat: null,
          name: 'Owen Mercer',
          first: 'Owen',
          last: 'Mercer',
        }),
        makeRow({
          directory: 'la-sos-local-officials',
          unit_kind: 'city',
          unit_name: 'Crowley',
          office_title: 'City Marshal',
          body_name: null,
          seat: null,
          name: 'Clara Vance',
          first: 'Clara',
          last: 'Vance',
        }),
      ],
      units: [unit],
      offices: [chief, marshal],
      records,
      checkedAt: '2026-12-29T00:00:00Z',
      today: '2026-12-29',
    });

    expect(placed.holdings.map((h) => [h.name, h.officeKey])).toEqual([
      ['Owen Mercer', chief.slug],
      ['Clara Vance', marshal.slug],
    ]);
  });

  it('places remainder members at large ONLY when every ward is named, and holds when any ward is missing', () => {
    const unit = makeUnit('census:900004', 'OH', 'city', 'Alliance City');
    const ward1 = makeOffice(
      'oh-alliance-ward-1',
      unit.source_key,
      'city-council',
      1,
      'Ward 1',
      'Alliance City Council, Ward 1',
    );
    const ward2 = makeOffice(
      'oh-alliance-ward-2',
      unit.source_key,
      'city-council',
      1,
      'Ward 2',
      'Alliance City Council, Ward 2',
    );
    const atLarge = makeOffice(
      'oh-alliance-at-large',
      unit.source_key,
      'city-council',
      2,
      'At-Large',
      'Alliance City Council, At-Large',
    );

    // All wards named + 2 unlabeled members fit 2 at-large seats -> placed at large.
    const fullPlaced = placeDirectoryRows({
      rows: [
        makeRow({
          directory: 'oh-stark-elected-officials',
          unit_name: 'Alliance',
          seat: 'Ward 1',
          name: 'Alice One',
          first: 'Alice',
          last: 'One',
        }),
        makeRow({
          directory: 'oh-stark-elected-officials',
          unit_name: 'Alliance',
          seat: 'Ward 2',
          name: 'Bob Two',
          first: 'Bob',
          last: 'Two',
        }),
        makeRow({
          directory: 'oh-stark-elected-officials',
          unit_name: 'Alliance',
          seat: null,
          name: 'Carol Large',
          first: 'Carol',
          last: 'Large',
        }),
        makeRow({
          directory: 'oh-stark-elected-officials',
          unit_name: 'Alliance',
          seat: null,
          name: 'David Large',
          first: 'David',
          last: 'Large',
        }),
      ],
      units: [unit],
      offices: [ward1, ward2, atLarge],
      checkedAt: '2026-12-29T00:00:00Z',
      today: '2026-12-29',
    });
    expect(
      fullPlaced.holdings.filter((h) => h.officeKey === atLarge.slug).map((h) => h.name),
    ).toEqual(['Carol Large', 'David Large']);

    // Ward 2 missing -> NEVER place unlabeled person at large!
    const missingWardPlaced = placeDirectoryRows({
      rows: [
        makeRow({
          directory: 'oh-stark-elected-officials',
          unit_name: 'Alliance',
          seat: 'Ward 1',
          name: 'Alice One',
          first: 'Alice',
          last: 'One',
        }),
        makeRow({
          directory: 'oh-stark-elected-officials',
          unit_name: 'Alliance',
          seat: null,
          name: 'Carol Large',
          first: 'Carol',
          last: 'Large',
        }),
      ],
      units: [unit],
      offices: [ward1, ward2, atLarge],
      checkedAt: '2026-12-29T00:00:00Z',
      today: '2026-12-29',
    });
    expect(missingWardPlaced.holdings.some((h) => h.officeKey === atLarge.slug)).toBe(false);
  });

  it('matches named district seats onto comma-suffixed supervisor offices (Brookland District)', () => {
    const unit = makeUnit('census:900005', 'VA', 'county', 'Henrico County');
    const brookland = makeOffice(
      'va-henrico-supervisor-brookland',
      unit.source_key,
      'county-commission',
      1,
      null,
      'Henrico County Supervisor, Brookland',
    );
    const tuckahoe = makeOffice(
      'va-henrico-supervisor-tuckahoe',
      unit.source_key,
      'county-commission',
      1,
      null,
      'Henrico County Supervisor, Tuckahoe',
    );

    const placed = placeDirectoryRows({
      rows: [
        makeRow({
          directory: 'va-election-winners',
          unit_kind: 'county',
          unit_name: 'Henrico County',
          office_title: 'Supervisor',
          body_name: 'Board of Supervisors',
          seat: 'Brookland District',
          name: 'Maya Alvarez',
          first: 'Maya',
          last: 'Alvarez',
        }),
      ],
      units: [unit],
      offices: [brookland, tuckahoe],
      checkedAt: '2026-12-29T00:00:00Z',
      today: '2026-12-29',
    });
    expect(placed.holdings.map((h) => [h.name, h.officeKey])).toEqual([
      ['Maya Alvarez', brookland.slug],
    ]);
  });

  it('matches NC Albemarle and MN soil-district aliases in matchDirectoryUnit', () => {
    const units: DirectoryUnitRef[] = [
      {
        source_key: 'census:153429',
        state: 'NC',
        kind: 'special_district',
        name: 'Camden Soil and Water Conservation District',
      },
      {
        source_key: 'census:149949',
        state: 'MN',
        kind: 'special_district',
        name: 'East Polk Soil & Conservation District',
      },
      {
        source_key: 'census:150009',
        state: 'MN',
        kind: 'special_district',
        name: 'Washington County Soil and Water Conservation District',
      },
    ];

    expect(
      matchDirectoryUnit(
        {
          directory: 'nc-swcd-supervisors',
          unit_kind: 'special_district',
          unit_name: 'Albemarle - Camden Soil and Water Conservation District',
          unit_county: 'Camden County',
        },
        units,
      ),
    ).toBe('census:153429');

    expect(
      matchDirectoryUnit(
        {
          directory: 'mn-cfb-officials',
          unit_kind: 'special_district',
          unit_name: 'Polk, East Soil and Water Conservation District',
          unit_county: null,
        },
        units,
      ),
    ).toBe('census:149949');

    expect(
      matchDirectoryUnit(
        {
          directory: 'mn-cfb-officials',
          unit_kind: 'special_district',
          unit_name: 'Washington Conservation District Soil and Water Conservation District',
          unit_county: null,
        },
        units,
      ),
    ).toBe('census:150009');
  });

  it('records both source lists and both first days when a 1-seat office is held with 2 conflicting names', () => {
    const sheriffHoldingA: RosterHolding = {
      kind: 'directory',
      directory: 'tx-county-sheriffs',
      officeKey: 'tx-sample-county-sheriff',
      name: 'Old Sheriff',
      first: 'Old',
      middle: null,
      last: 'Sheriff',
      suffix: null,
      party: null,
      website: null,
      seatLabel: null,
      since: '2027-01-01',
      sinceProof: {
        source_url: 'https://example.invalid/list-a',
        checked_at: '2026-12-28T00:00:00.000Z',
        quote: 'Old Sheriff since 2027-01-01',
        confidence: 'medium',
      },
      termEnd: '2030-12-31',
      termEndProof: {
        source_url: 'https://example.invalid/list-a',
        checked_at: '2026-12-28T00:00:00.000Z',
        quote: 'Old Sheriff term ends 2030-12-31',
        confidence: 'medium',
      },
      proof: {
        source_url: 'https://example.invalid/list-a',
        checked_at: '2026-12-28T00:00:00.000Z',
        quote: 'Old Sheriff',
        confidence: 'medium',
      },
      listedOn: '2026-12-28',
    };
    const sheriffHoldingB: RosterHolding = {
      kind: 'directory',
      directory: 'tx-sos-county-officers',
      officeKey: 'tx-sample-county-sheriff',
      name: 'New Sheriff',
      first: 'New',
      middle: null,
      last: 'Sheriff',
      suffix: null,
      party: null,
      website: null,
      seatLabel: null,
      since: '2027-01-01',
      sinceProof: {
        source_url: 'https://example.invalid/list-b',
        checked_at: '2026-12-29T00:00:00.000Z',
        quote: 'New Sheriff since 2027-01-01',
        confidence: 'medium',
      },
      termEnd: '2029-12-31',
      termEndProof: {
        source_url: 'https://example.invalid/list-b',
        checked_at: '2026-12-29T00:00:00.000Z',
        quote: 'New Sheriff term ends 2029-12-31',
        confidence: 'medium',
      },
      proof: {
        source_url: 'https://example.invalid/list-b',
        checked_at: '2026-12-29T00:00:00.000Z',
        quote: 'New Sheriff',
        confidence: 'medium',
      },
      listedOn: '2026-12-29',
    };

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [sheriffHoldingA, sheriffHoldingB],
      seats: new Map([['tx-sample-county-sheriff', 1]]),
      derived: [],
      vacancies: [],
    });

    expect(merged.officeholders).toHaveLength(0);
    expect(merged.singleSeatConflicts).toEqual([
      {
        officeKey: 'tx-sample-county-sheriff',
        sourceLists: ['tx-county-sheriffs', 'tx-sos-county-officers'],
        firstDays: ['2027-01-01', '2027-01-01'],
        heldCount: 2,
      },
    ]);
  });
});
