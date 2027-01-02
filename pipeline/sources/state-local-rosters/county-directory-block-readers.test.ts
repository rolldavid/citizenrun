import { describe, expect, it } from 'vitest';
import type { BJurisdiction } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import {
  BLOCK_HEADING_READER_EXCLUDED_DIRECTORIES,
  DISTRICT_TABLE_READER_DIRECTORIES,
  createCountyUnitAliaser,
  extractEmbeddedDocumentDate,
  extractHtmlModifiedDate,
  formatUndatedProvenanceNote,
  isSeatNotVotedSinceEdition,
  normalizeDistrictAliasKey,
  parseCensusAnchoredBlockDirectory,
  parseDistrictTableDirectory,
  unitBelongsToCounty,
  type CountyScopedJurisdiction,
} from './county-directory-block-readers.ts';
import {
  HELD_COUNTY_LOCAL_DIRECTORIES,
  buildCountyPlaceIndex,
  parseCountyLocalDirectory,
} from './county-local-directories.ts';
import { isMnNovemberTown, getMnCountyTownPageProfile } from './mn-county-town-pages.ts';
import { parseKsShawneeTownshipsHtml } from './midwest-plains-directories.ts';
import {
  DAKOTA_PRE_MARCH_2026_HELD_DIRECTORIES,
  finalizePlainsCandidates,
  parsePlainsCountyDirectoryBytes,
  resolvePlainsFreshness,
} from './plains-county-directories.ts';
import { mergeSanBernardinoRosterAndInLieu } from './ca-registrar-directories.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';
import {
  buildCountyDirectoryAuditReport,
  directoryHolderOf,
  enrichUnitsWithCountyKey,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';

function makeEntry(overrides: Partial<CountyLocalDirectoryEntry> = {}): CountyLocalDirectoryEntry {
  return {
    directory: overrides.directory ?? 'mn-marshall-local-directory',
    state: overrides.state ?? 'MN',
    county: overrides.county ?? 'Marshall',
    county_geoid: overrides.county_geoid ?? '27089',
    publisher: overrides.publisher ?? 'County Auditor',
    landing_url: overrides.landing_url ?? 'https://example.invalid/directory',
    edition_link: overrides.edition_link ?? {
      href_pattern: null,
      text_pattern: null,
      direct_url: 'https://example.invalid/directory.pdf',
      pick: 'direct',
    },
    format: overrides.format ?? 'pdf',
    shape: overrides.shape ?? 'block',
    voter_report_kind: overrides.voter_report_kind ?? null,
    term_date_order: overrides.term_date_order ?? 'none',
    term_end_day: overrides.term_end_day ?? null,
    skip_words: overrides.skip_words ?? [],
    expected_refresh_by: overrides.expected_refresh_by ?? '2027-06-30',
    turnover_hold_on: overrides.turnover_hold_on !== undefined ? overrides.turnover_hold_on : null,
    edition_date: overrides.edition_date !== undefined ? overrides.edition_date : '2026-11-17',
    last_election_date:
      overrides.last_election_date !== undefined ? overrides.last_election_date : null,
    effective_from: overrides.effective_from ?? null,
    expected_kinds: overrides.expected_kinds ?? ['township', 'city'],
    county_board: overrides.county_board ?? null,
    column_split: overrides.column_split ?? false,
    title_after_name: overrides.title_after_name ?? false,
    name_order: overrides.name_order ?? 'first_last',
    max_bytes: overrides.max_bytes ?? null,
    notes: overrides.notes ?? null,
  };
}

function makeUnit(
  overrides: Partial<CountyScopedJurisdiction> & {
    readonly source_key: string;
    readonly name: string;
    readonly kind: BJurisdiction['kind'];
    readonly state: string;
  },
): CountyScopedJurisdiction {
  return {
    source_key: overrides.source_key,
    kind: overrides.kind,
    name: overrides.name,
    state: overrides.state,
    census_id: overrides.census_id ?? null,
    parent_key: overrides.parent_key !== undefined ? overrides.parent_key : null,
    population: overrides.population ?? 1000,
    website: overrides.website ?? null,
    timezone: overrides.timezone ?? null,
    budget_cents: overrides.budget_cents ?? null,
    budget_year: overrides.budget_year ?? null,
    census_active: overrides.census_active ?? true,
    label_lng: overrides.label_lng ?? null,
    label_lat: overrides.label_lat ?? null,
    field_meta: overrides.field_meta ?? {},
    ...(overrides.county_geoid !== undefined ? { county_geoid: overrides.county_geoid } : {}),
    ...(overrides.county_geoids !== undefined ? { county_geoids: overrides.county_geoids } : {}),
  };
}

describe('county key enrichment and per-body over-seat drop', () => {
  it('enriches places with county_geoid from the office inventory and matches single and multi-county units', () => {
    const baseUnits: BJurisdiction[] = [
      makeUnit({
        source_key: 'township:MN:27167001',
        name: 'Akron Township',
        kind: 'township',
        state: 'MN',
        parent_key: 'state:MN',
      }),
      makeUnit({
        source_key: 'city:MN:27167002',
        name: 'Border City',
        kind: 'city',
        state: 'MN',
        parent_key: 'state:MN',
      }),
      makeUnit({
        source_key: 'township:MN:27999001',
        name: 'Akron Township',
        kind: 'township',
        state: 'MN',
        parent_key: 'state:MN',
      }),
    ];

    const enriched = enrichUnitsWithCountyKey(baseUnits, [
      { jurisdiction_key: 'township:MN:27167001', county_geoid: '27167' },
      { jurisdiction_key: 'city:MN:27167002', county_geoid: '27167' },
      { jurisdiction_key: 'city:MN:27167002', county_geoid: '27111' },
      { jurisdiction_key: 'township:MN:27999001', county_geoid: '27999' },
    ]);

    const first = enriched[0];
    const second = enriched[1];
    if (!first || !second) throw new Error('expected enriched units');
    expect(first.parent_key).toBe('county:27167');
    expect(unitBelongsToCounty(first, '27167')).toBe(true);
    expect(unitBelongsToCounty(first, '27999')).toBe(false);
    expect(unitBelongsToCounty(second, '27167')).toBe(true);
    expect(unitBelongsToCounty(second, '27111')).toBe(true);

    const wilkinEntry = makeEntry({
      directory: 'mn-wilkin-local-directory',
      state: 'MN',
      county: 'Wilkin',
      county_geoid: '27167',
      expected_kinds: ['township', 'city'],
    });
    const idx = buildCountyPlaceIndex(wilkinEntry, enriched);
    expect(idx.expectedPlaces.map((p) => p.name)).toEqual(['Akron Township', 'Border City']);
  });

  it('matches Minnesota November towns when county key comes from office inventory', () => {
    const profile = getMnCountyTownPageProfile('mn-otter-tail-townships-directory');
    if (profile === null) throw new Error('expected Otter Tail profile');
    const enriched = enrichUnitsWithCountyKey(
      [
        makeUnit({
          source_key: 'township:MN:2711149300',
          name: 'Perham Township',
          kind: 'township',
          state: 'MN',
          parent_key: 'state:MN',
        }),
      ],
      [{ jurisdiction_key: 'township:MN:2711149300', county_geoid: profile.countyGeoid }],
    );
    expect(typeof isMnNovemberTown(profile, 'Perham', enriched)).toBe('boolean');
    expect(enriched[0]?.parent_key).toBe(`county:${profile.countyGeoid}`);
  });

  it('drops only the over-seat body and preserves clean bodies and clean units in the same county', () => {
    const entry = makeEntry({
      directory: 'il-shelby-local-directory',
      state: 'IL',
      county: 'Shelby',
      county_geoid: '17173',
      edition_date: '2026-12-08',
      last_election_date: '2025-04-01',
      expected_kinds: ['township'],
    });

    const lines = [
      'Ash Grove Township',
      'Supervisor: Alice Mercer',
      'Clerk: Brian Foster',
      'Trustees',
      'Clara Hayes',
      'David Brooks',
      'Elena Rivera',
      'Frank Carter',
      'Grace Extra',
      'Big Spring Township',
      'Supervisor: Henry Brooks',
      'Clerk: Irene Walsh',
      'Trustees',
      'Jacob Stone',
      'Kelly Norris',
      'Liam Parker',
      'Maya Quinn',
    ];

    const parsed = parseCountyLocalDirectory({
      entry,
      lines,
      sourceUrl: 'https://example.invalid/shelby.pdf',
      readOn: '2026-12-29',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.diagnostics.overSeatBodies).toHaveLength(1);
    expect(parsed.diagnostics.overSeatBodies[0]?.unitName).toBe('Ash Grove');
    // Over-seat Trustee body of Ash Grove is dropped; clean Ash Grove Supervisor/Clerk and all Big Spring stay!
    expect(
      parsed.rows.some((r) => r.unit.name === 'Ash Grove' && r.officeTitle === 'Trustee'),
    ).toBe(false);
    expect(
      parsed.rows.filter((r) => r.unit.name === 'Ash Grove').map((r) => r.officeTitle),
    ).toEqual(['Supervisor', 'Clerk']);
    expect(parsed.rows.filter((r) => r.unit.name === 'Big Spring')).toHaveLength(6);
  });

  it('releases Oakland MI, Jefferson WI, and Shiawassee MI off HELD_COUNTY_LOCAL_DIRECTORIES now that cell_book reads them while keeping unverified directories held', () => {
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('mi-oakland-county-directory')).toBe(false);
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('wi-jefferson-local-directory')).toBe(false);
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('mi-shiawassee-directory')).toBe(false);
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('nd-richland-townships-directory')).toBe(true);
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('wi-pierce-local-directory')).toBe(true);
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('mo-linn-townships-directory')).toBe(true);
  });
});

describe('Census-anchored block, column, and dotted-title municipal reader', () => {
  it('reads title rows above name rows, repeated-cell headings, and dotted titles while never treating a title line as a person', () => {
    const entry = makeEntry({
      directory: 'mn-marshall-local-directory',
      state: 'MN',
      county: 'Marshall',
      county_geoid: '27089',
      edition_date: '2026-11-17',
      expected_kinds: ['township', 'city'],
    });
    const countyUnits = [
      { source_key: 'township:MN:1', name: 'Agder Township', kind: 'township' as const },
      { source_key: 'township:MN:2', name: 'Alma Township', kind: 'township' as const },
      { source_key: 'township:MN:3', name: 'Augsburg Township', kind: 'township' as const },
    ];

    const lines = [
      // Multi-column title header above name row (Marshall MN layout)
      'Clerk | Treasurer | Supervisor | Supervisor | Chair',
      'Agder | Alice Mercer | Brian Foster | Clara Hayes | David Brooks | Elena Rivera',
      // Repeated-cell heading + dotted/dashed title leaders
      'Alma | Alma | Alma',
      'Clerk............ Frank Carter',
      'Treasurer-------- Grace Patel',
      'Deputy Clerk..... Should Never Appear',
      // Title on one line, name on next, plus another title on the line below a title (must never slip!)
      'Augsburg Township',
      'Clerk',
      'Treasurer',
      'Supervisor',
      'Henry Walsh',
    ];

    const res = parseCensusAnchoredBlockDirectory({
      entry,
      lines,
      countyUnits,
      placeNames: new Set(['marshall', 'agder', 'alma', 'augsburg']),
      sourceUrl: 'https://example.invalid/marshall.pdf',
      readOn: '2026-12-29',
      editionDate: '2026-11-17',
    });

    const summary = res.rows.map(
      (r) => `${r.unit.name}|${r.officeTitle ?? ''}|${r.holder?.full ?? ''}`,
    );
    expect(summary).toContain('Agder|Clerk|Alice Mercer');
    expect(summary).toContain('Agder|Treasurer|Brian Foster');
    expect(summary).toContain('Agder|Supervisor|Clara Hayes');
    expect(summary).toContain('Agder|Supervisor|David Brooks');
    expect(summary).toContain('Agder|Supervisor|Elena Rivera');
    expect(summary).toContain('Alma|Clerk|Frank Carter');
    expect(summary).toContain('Alma|Treasurer|Grace Patel');
    expect(summary).toContain('Augsburg|Supervisor|Henry Walsh');
    // Deputy Clerk skipped; standalone "Treasurer" line NEVER becomes Clerk's person name!
    expect(summary.some((s) => s.includes('Should Never Appear'))).toBe(false);
    expect(summary.some((s) => s.includes('Augsburg|Clerk|Treasurer'))).toBe(false);
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads column-by-column PDF tables with >=10 aligned place, title, and name cells', () => {
    const entry = makeEntry({
      directory: 'mn-roseau-local-directory',
      state: 'MN',
      county: 'Roseau',
      county_geoid: '27135',
      edition_date: '2026',
      expected_kinds: ['township'],
    });
    const placeNamesList = [
      'Algoma',
      'Barnett',
      'Barto',
      'Beaver',
      'Cedarbend',
      'Deer',
      'Dewey',
      'Dieter',
      'Enstrom',
      'Falun',
    ];
    const countyUnits = placeNamesList.map((n, i) => ({
      source_key: `township:MN:${String(i + 1)}`,
      name: `${n} Township`,
      kind: 'township' as const,
    }));
    const lines = [
      placeNamesList.join(' | '),
      placeNamesList.map(() => 'Clerk').join(' | '),
      placeNamesList
        .map((_n, i) => `First${String.fromCharCode(65 + i)} Last${String.fromCharCode(65 + i)}`)
        .join(' | '),
    ];

    const res = parseCensusAnchoredBlockDirectory({
      entry,
      lines,
      countyUnits,
      placeNames: new Set(['roseau', ...placeNamesList.map((n) => n.toLowerCase())]),
      sourceUrl: 'https://example.invalid/roseau.pdf',
      readOn: '2026-12-29',
      editionDate: '2026',
    });

    expect(res.rows).toHaveLength(10);
    expect(res.placesPrinted).toBe(10);
    expect(res.rows.every((r) => r.officeTitle === 'Clerk')).toBe(true);
  });

  it('aligns per-column term expires, trailing MB metadata flags, and combined Clerk/Treasurer blocks', () => {
    const entry = makeEntry({
      directory: 'mn-roseau-local-directory',
      state: 'MN',
      county: 'Roseau',
      county_geoid: '27135',
      edition_date: '2026',
      expected_kinds: ['township'],
    });
    const countyUnits = [
      { source_key: 'township:MN:1', name: 'Polonia Township', kind: 'township' as const },
      { source_key: 'township:MN:2', name: 'Stokes Township', kind: 'township' as const },
    ];
    const lines = [
      'Polonia | November Election | MB',
      'Supervisor A | Supervisor B | Supervisor C | Clerk/Treasurer | Treasurer',
      '* Ada Example | Ben Sample | Cora Fixture | Dana Synth',
      'Current Term | 2016-2028 | 2022-2026 | 2014-2026 | 2028',
      'Stokes | November Election',
      'Supervisor A | Supervisor B | Supervisor C | Clerk | Treasurer | MB',
      '* Evan Example | Fay Sample | Gus Fixture | Hal Synth | Ida Tester',
      'term expires | 2028 | 2026 | 2026 | 2028 | 2026',
    ];
    const res = parseCensusAnchoredBlockDirectory({
      entry,
      lines,
      countyUnits,
      placeNames: new Set(['roseau', 'polonia', 'stokes']),
      sourceUrl: 'https://example.invalid/roseau.pdf',
      readOn: '2027-01-02',
      editionDate: '2026',
    });
    expect(res.placesPrinted).toBe(2);
    expect(res.expiredTermRows).toBe(5);
    expect(
      res.rows.map(
        (r) => `${r.unit.name}|${r.officeTitle ?? ''}|${r.holder?.full ?? ''}|${r.termEnd ?? ''}`,
      ),
    ).toEqual([
      'Polonia|Supervisor|Ada Example|2028',
      'Polonia|Clerk-Treasurer|Dana Synth|2028',
      'Stokes|Supervisor|Evan Example|2028',
      'Stokes|Clerk|Hal Synth|2028',
    ]);
  });

  it('strictly excludes all 16 mixed-column / old-edition directories from the block reader', () => {
    const mustExclude = [
      'mi-oakland-county-directory',
      'mi-benzie-directory',
      'il-vermilion-local-directory',
      'wi-iowa-local-directory',
      'ny-essex-local-directory',
      'ny-herkimer-local-directory',
      'mi-chippewa-local-directory',
      'mo-boonslick-region-municipal-directory',
      'wv-region3-regional-directory',
      'mo-carroll-municipal-directory',
      'oh-ottawa-local-directory',
      'oh-defiance-townships-directory',
      'ks-smith-townships-directory',
      'ny-cattaraugus-local-directory',
      'oh-hardin-townships-directory',
      'oh-warren-local-directory',
    ];
    for (const dir of mustExclude) {
      expect(BLOCK_HEADING_READER_EXCLUDED_DIRECTORIES.has(dir)).toBe(true);
      const res = parseCensusAnchoredBlockDirectory({
        entry: makeEntry({ directory: dir }),
        lines: ['Alma Township', 'Clerk: Alice Mercer'],
        countyUnits: [{ source_key: 'township:MN:1', name: 'Alma Township', kind: 'township' }],
        placeNames: new Set(['alma']),
        sourceUrl: 'https://example.invalid/excluded.pdf',
        readOn: '2026-12-29',
        editionDate: '2026-11-17',
      });
      expect(res.rows).toHaveLength(0);
    }
  });
});

describe('county district tables reader (Skagit, Stanislaus, Ventura, Sacramento)', () => {
  it('excludes Secretary lines on Skagit WA tables while reading Commissioners cleanly', () => {
    expect(DISTRICT_TABLE_READER_DIRECTORIES.has('wa-skagit-local-directory')).toBe(true);
    const entry = makeEntry({
      directory: 'wa-skagit-local-directory',
      state: 'WA',
      county: 'Skagit',
      county_geoid: '53057',
      edition_date: '2026-11-20',
      expected_kinds: ['city', 'school_district', 'special_district'],
    });
    const units = [
      makeUnit({
        source_key: 'special_district:WA:53057-fire-4',
        name: 'Skagit County Fire Protection District 4',
        kind: 'special_district',
        state: 'WA',
        parent_key: 'county:53057',
      }),
    ];

    const lines = [
      'Fire Protection Dist. #4',
      'Position | Last Name | First Name',
      'Commissioner Position 1 | Mercer | Alice',
      'Commissioner Position 2 | Foster | Brian',
      'Secretary | Staffperson | Nora',
      'Board Secretary | Clerkperson | Owen',
      'General Manager | Managerperson | Paula',
    ];

    const res = parseDistrictTableDirectory({
      entry,
      lines,
      countyUnits: units,
      sourceUrl: 'https://example.invalid/skagit.pdf',
      readOn: '2026-12-29',
      editionDate: '2026-11-20',
    });

    expect(res.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Commissioner', 'Position 1', 'Alice Mercer'],
      ['Commissioner', 'Position 2', 'Brian Foster'],
    ]);
  });

  it('parses Ventura Layout 1, Stanislaus Layout 3, and stacked Layout 4 while filtering expired years', () => {
    const entry = makeEntry({
      directory: 'ca-stanislaus-local-directory',
      state: 'CA',
      county: 'Stanislaus',
      county_geoid: '06099',
      edition_date: '2026-12-11',
      expected_kinds: ['city', 'school_district', 'special_district'],
    });
    const units = [
      makeUnit({
        source_key: 'school_district:CA:06099-oak',
        name: 'Oak Valley Unified School District',
        kind: 'school_district',
        state: 'CA',
        parent_key: 'county:06099',
      }),
      makeUnit({
        source_key: 'special_district:CA:06099-water',
        name: 'Riverbend Water District',
        kind: 'special_district',
        state: 'CA',
        parent_key: 'county:06099',
      }),
    ];

    const lines = [
      // Layout 1 (Ventura OIMR011-style)
      '3150 | Oak Valley USD Trustee Area 2',
      '3150 | - | 1 | Alice Mercer | Incumbent 12/01/2024 to 12/01/2028',
      '3150 | - | 2 | Expired Person | Incumbent 12/01/2022 to 12/04/2026',
      // Layout 3 (Stanislaus pipe table)
      'Oak Valley Unified School District',
      'Board Member | - | Area 3 | Brian Foster | 2028',
      'Board Member | - | Area 4 | Stale Holder | 2026',
      // Layout 4 (Stacked LAST, FIRST)
      'Riverbend Water Dist.',
      'Member, Board of Directors Division 1',
      'HAYES, CLARA',
    ];

    const res = parseDistrictTableDirectory({
      entry,
      lines,
      countyUnits: units,
      sourceUrl: 'https://example.invalid/stanislaus.pdf',
      readOn: '2026-12-29',
      editionDate: '2026-12-11',
    });

    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Oak Valley Unified School District', 'Board Member', 'Area 2', 'Alice Mercer'],
      ['Oak Valley Unified School District', 'Board Member', 'Area 3', 'Brian Foster'],
      ['Riverbend Water District', 'Director', 'Division 1', 'Clara Hayes'],
    ]);
    expect(res.expiredTermRows).toBe(2);
  });

  it('preserves STAFF in alias normalization so village staff headings never match governing bodies', () => {
    const aliaser = createCountyUnitAliaser([{ name: 'Howard Village', kind: 'village' }], 'Brown');
    expect(normalizeDistrictAliasKey('Village of Howard Staff', 'Brown')).toContain('staff');
    expect(aliaser('Village of Howard Staff', 'village')).toBeNull();
  });
});

describe('unified undated-page rule, dynamic clock guard, Dakota dark hold, and old-edition post-vote filter', () => {
  it('uses embedded HTML date (Kingsbury), ignores dynamic clock dates (Davison), and emits undated provenance note', async () => {
    // 1. Kingsbury SD carries an embedded file date (2026-08-11)
    const kingsburyHtml = `
      <html>
        <head><meta property="article:modified_time" content="2026-08-11T14:22:00Z" /></head>
        <body>
          <p>Badger Township</p>
          <p>Chairman - Alice Mercer</p>
          <p>Clerk - Brian Foster</p>
          <p>Treasurer - Clara Hayes</p>
        </body>
      </html>`;
    expect(
      extractHtmlModifiedDate(kingsburyHtml, '2026-12-29', {
        directory: 'sd-kingsbury-townships-directory',
      }),
    ).toBe('2026-08-11');

    const kingsburyEntry = makeEntry({
      directory: 'sd-kingsbury-townships-directory',
      state: 'SD',
      county: 'Kingsbury',
      county_geoid: '46077',
      format: 'html',
      shape: 'plains_county_book',
      edition_date: null,
      last_election_date: null,
      turnover_hold_on: '2027-03-02',
      expected_kinds: ['township'],
    });
    const kingsburyParsed = await parsePlainsCountyDirectoryBytes({
      entry: kingsburyEntry,
      bytes: Buffer.from(kingsburyHtml, 'utf8'),
      sourceUrl: 'https://example.invalid/kingsbury',
      readOn: '2026-12-29',
    });
    expect(kingsburyParsed.freshnessBlocked).toBeNull();
    expect(kingsburyParsed.rows).toHaveLength(3);
    expect(kingsburyParsed.rows.every((r) => r.asOf === '2026-08-11')).toBe(true);

    // 2. Davison SD prints today's clock date -> treated as UNDATED (`asOf: null` + undated note!)
    const davisonHtml = `
      <html>
        <head><meta name="last-modified" content="2026-12-29" /></head>
        <body>
          <div>Updated on: December 29, 2026</div>
          <table>
            <tr><td>Badger Township</td></tr>
            <tr><td>Alice Mercer, Chairman</td></tr>
            <tr><td>Brian Foster, Clerk</td></tr>
            <tr><td>Clara Hayes, Treasurer</td></tr>
          </table>
        </body>
      </html>`;
    expect(
      extractEmbeddedDocumentDate({
        format: 'html',
        bytes: Buffer.from(davisonHtml, 'utf8'),
        readOn: '2026-12-29',
        directory: 'sd-davison-townships-directory',
      }),
    ).toBeNull();

    const davisonEntry = makeEntry({
      directory: 'sd-davison-townships-directory',
      state: 'SD',
      county: 'Davison',
      county_geoid: '46035',
      format: 'html',
      shape: 'plains_county_book',
      edition_date: null,
      last_election_date: null,
      turnover_hold_on: '2027-03-02',
      expected_kinds: ['township'],
    });
    const davisonParsed = await parsePlainsCountyDirectoryBytes({
      entry: davisonEntry,
      bytes: Buffer.from(davisonHtml, 'utf8'),
      sourceUrl: 'https://example.invalid/davison',
      readOn: '2026-12-29',
    });
    expect(davisonParsed.freshnessBlocked).toBeNull();
    expect(davisonParsed.rows).toHaveLength(3);
    expect(davisonParsed.rows.every((r) => r.asOf === null)).toBe(true);
    expect(
      davisonParsed.rows.every((r) => r.quote.includes(formatUndatedProvenanceNote('2026-12-29'))),
    ).toBe(true);

    // 3. Undated page whose lastPageChangeDate predates last_election_date is refused!
    expect(
      resolvePlainsFreshness({
        entry: { edition_date: null, last_election_date: '2026-11-03' },
        lastPageChangeDate: '2026-08-01',
        readOn: '2026-12-29',
      }),
    ).toEqual({ ok: false, reason: 'stale_edition' });
  });

  it('parses Shawnee County KS stacked title-then-name HTML under the unified undated-page rule', async () => {
    const html = `
      <div>
        <h3>Auburn Township</h3>
        <p>Trustee</p>
        <p>Alice Mercer</p>
        <p>123 Main St, Auburn, KS 66402 | 785-555-0101</p>
        <p>Treasurer</p>
        <p>Brian Foster</p>
        <p>Clerk</p>
        <p>Clara Hayes</p>
      </div>`;
    const cands = parseKsShawneeTownshipsHtml(html);
    expect(cands.map((c) => `${c.unitName}|${c.officeTitle}|${c.holder.full}`)).toEqual([
      'Auburn|Trustee|Alice Mercer',
      'Auburn|Treasurer|Brian Foster',
      'Auburn|Clerk|Clara Hayes',
    ]);

    const entry = makeEntry({
      directory: 'ks-shawnee-townships-directory',
      state: 'KS',
      county: 'Shawnee',
      county_geoid: '20177',
      format: 'html',
      shape: 'plains_county_book',
      edition_date: null,
      last_election_date: '2024-11-05',
      turnover_hold_on: '2027-01-11',
      expected_kinds: ['township'],
    });
    const parsed = await parsePlainsCountyDirectoryBytes({
      entry,
      bytes: Buffer.from(html, 'utf8'),
      sourceUrl: 'https://example.invalid/shawnee',
      readOn: '2026-12-29',
    });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows.every((r) => r.asOf === null && !rowCarriesContact(r))).toBe(true);
  });

  it('keeps all 10 pre-March-2026 Dakota town-meeting directories dark until an edition after March 2027', () => {
    expect(DAKOTA_PRE_MARCH_2026_HELD_DIRECTORIES.size).toBe(10);
    const fosterEntry = makeEntry({
      directory: 'nd-foster-townships-directory',
      state: 'ND',
      county: 'Foster',
      county_geoid: '38031',
      format: 'pdf',
      shape: 'plains_county_book',
      edition_date: '2025-11-13',
      turnover_hold_on: '2027-03-16',
      expected_kinds: ['township'],
    });
    const chairHolder = holderName('Alice Mercer');
    if (chairHolder === null) throw new Error('expected chair holder');
    const dark = finalizePlainsCandidates({
      entry: fosterEntry,
      candidates: [
        {
          unitName: 'Birtsell',
          unitKind: 'township',
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          seat: null,
          role: 'Chair',
          holder: chairHolder,
          printedTitle: 'Chairman',
          termEnd: '2027-03',
        },
      ],
      unreadLines: [],
      sourceUrl: 'https://example.invalid/foster.pdf',
      readOn: '2026-12-29',
      editionDate: '2025-11-13',
    });
    expect(dark.rows).toHaveLength(0);
    expect(dark.heldTurnoverRows).toBe(1);

    // Post-March-2027 edition opens cleanly!
    const reopened = finalizePlainsCandidates({
      entry: { ...fosterEntry, edition_date: '2027-04-01' },
      candidates: [
        {
          unitName: 'Birtsell',
          unitKind: 'township',
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          seat: null,
          role: 'Chair',
          holder: chairHolder,
          printedTitle: 'Chairman',
          termEnd: '2029-03',
        },
      ],
      unreadLines: [],
      sourceUrl: 'https://example.invalid/foster-2027.pdf',
      readOn: '2027-04-10',
      editionDate: '2027-04-01',
    });
    expect(reopened.rows).toHaveLength(1);
  });

  it('filters old editions to emit ONLY seats proven not voted since edition_date', () => {
    expect(
      isSeatNotVotedSinceEdition({
        editionDate: '2026-10-06',
        lastElectionDate: '2026-11-03',
        termEnd: '2028-12-01',
        readOn: '2026-12-29',
        state: 'CA',
        unitKind: 'special_district',
      }),
    ).toBe(true);
    expect(
      isSeatNotVotedSinceEdition({
        editionDate: '2026-10-06',
        lastElectionDate: '2026-11-03',
        termEnd: '2026-12-04',
        readOn: '2026-12-29',
        state: 'CA',
        unitKind: 'special_district',
      }),
    ).toBe(false);
    expect(
      isSeatNotVotedSinceEdition({
        editionDate: '2026-10-06',
        lastElectionDate: '2026-11-03',
        termEnd: null,
        readOn: '2026-12-29',
        state: 'CA',
        unitKind: 'special_district',
      }),
    ).toBe(false);

    // Old edition with mixed 2026 (voted) and 2028 (unvoted) seats emits ONLY 2028!
    const oldEntry = makeEntry({
      directory: 'tx-brazoria-local-directory',
      state: 'TX',
      county: 'Brazoria',
      county_geoid: '48039',
      edition_date: '2026-08-26',
      last_election_date: '2026-11-03',
      term_date_order: 'after_name',
      expected_kinds: ['school_district'],
    });
    const parsed = parseCountyLocalDirectory({
      entry: oldEntry,
      lines: [
        'Alvin Independent School District',
        'Board Member',
        'Alice Mercer 2028',
        'Brian Foster 2026',
        'Clara Undated',
      ],
      sourceUrl: 'https://example.invalid/brazoria.pdf',
      readOn: '2026-12-29',
    });
    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual(['Alice Mercer']);

    // San Bernardino merge: when HTML roster is pre-Nov-2026, optional isUnvotedSeat admits ONLY unvoted seats!
    const inLieuRow = directoryRow({
      directory: 'ca-san-bernardino-local-directory',
      unit: {
        state: 'CA',
        name: 'Crestline Water District',
        kind: 'special_district',
        county: 'San Bernardino',
      },
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      seat: 'Division 1',
      holder: holderName('Alice Mercer'),
      termEnd: '2030-12-06',
      sourceUrl: 'https://example.invalid/inlieu.pdf',
      quote: 'In lieu notice',
      readOn: '2026-12-29',
      asOf: '2026-10-06',
    });
    const unvotedHtmlRow = directoryRow({
      directory: 'ca-san-bernardino-local-directory',
      unit: {
        state: 'CA',
        name: 'Crestline Water District',
        kind: 'special_district',
        county: 'San Bernardino',
      },
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      seat: 'Division 2',
      holder: holderName('Brian Foster'),
      termEnd: '2028-12-01',
      sourceUrl: 'https://example.invalid/sb.html',
      quote: 'Division 2 unvoted',
      readOn: '2026-12-29',
      asOf: '2026-10-06',
    });
    const contestedHtmlRow = directoryRow({
      directory: 'ca-san-bernardino-local-directory',
      unit: {
        state: 'CA',
        name: 'Crestline Water District',
        kind: 'special_district',
        county: 'San Bernardino',
      },
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      seat: 'Division 3',
      holder: holderName('Clara Oldboard'),
      termEnd: '2026-12-04',
      sourceUrl: 'https://example.invalid/sb.html',
      quote: 'Division 3 contested',
      readOn: '2026-12-29',
      asOf: '2026-10-06',
    });
    const merged = mergeSanBernardinoRosterAndInLieu(
      [unvotedHtmlRow, contestedHtmlRow],
      [inLieuRow],
      {
        isUnvotedSeat: (r) =>
          isSeatNotVotedSinceEdition({
            editionDate: '2026-10-06',
            lastElectionDate: '2026-11-03',
            termEnd: r.termEnd,
            readOn: '2026-12-29',
            state: 'CA',
            unitKind: 'special_district',
          }),
      },
    );
    expect(merged.rosterAdmitted).toBe(false);
    expect(merged.rows.map((r) => `${r.seat ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'Division 1:Alice Mercer',
      'Division 2:Brian Foster',
    ]);
  });
});

describe('Stage 9 structured 6-number audit report and old-edition post-vote placement guard', () => {
  it('emits all six numbers (seats, places_printed, rows_read, rows_held, rows_placed, seats_without_name) for ok and refused lists', () => {
    const report = buildCountyDirectoryAuditReport({
      state: 'IL',
      entries: [
        {
          directory: 'il-shelby-local-directory',
          state: 'IL',
          county: 'Shelby',
          county_geoid: '17173',
          expected_kinds: ['township', 'city'],
        },
        {
          directory: 'il-henry-local-directory',
          state: 'IL',
          county: 'Henry',
          county_geoid: '17073',
          expected_kinds: ['township', 'city'],
        },
      ],
      refs: [
        {
          slug: 'il-shelby-twp-sup',
          county_geoid: '17173',
          jurisdiction_kind: 'township',
          seats: 1,
        },
        {
          slug: 'il-shelby-twp-trustees',
          county_geoid: '17173',
          jurisdiction_kind: 'township',
          seats: 4,
        },
        {
          slug: 'il-henry-twp-sup',
          county_geoid: '17073',
          jurisdiction_kind: 'township',
          seats: 10,
        },
      ],
      outcomes: {
        'il-shelby-local-directory': 'ok',
        'il-henry-local-directory': 'refused',
      },
      rows: [
        { directory: 'il-shelby-local-directory', unit_name: 'Big Spring', unit_kind: 'township' },
        { directory: 'il-shelby-local-directory', unit_name: 'Big Spring', unit_kind: 'township' },
        { directory: 'il-shelby-local-directory', unit_name: 'Big Spring', unit_kind: 'township' },
      ],
      placedHoldings: [
        { directory: 'il-shelby-local-directory', officeKey: 'il-shelby-twp-sup' },
        { directory: 'il-shelby-local-directory', officeKey: 'il-shelby-twp-trustees' },
      ],
      telemetry: [{ directory: 'il-shelby-local-directory', dropReasons: { no_office: 1 } }],
      readAudits: new Map([['il-shelby-local-directory', { placesPrinted: 2, rowsHeld: 3 }]]),
    });

    expect(report).toEqual([
      {
        directory: 'il-shelby-local-directory',
        state: 'IL',
        county: 'Shelby',
        outcome: 'ok',
        seats: 5,
        places_printed: 2,
        rows_read: 3,
        rows_held: 4,
        rows_placed: 2,
        seats_without_name: 3,
      },
      {
        directory: 'il-henry-local-directory',
        state: 'IL',
        county: 'Henry',
        outcome: 'refused',
        seats: 10,
        places_printed: 0,
        rows_read: 0,
        rows_held: 0,
        rows_placed: 0,
        seats_without_name: 10,
      },
    ]);
  });

  it('prevents an old county directory edition from overwriting a seat voted since as_of in placeDirectoryRows', () => {
    const unit = makeUnit({
      source_key: 'special_district:CA:06071-water',
      name: 'Crestline Water District',
      kind: 'special_district',
      state: 'CA',
      parent_key: 'county:06071',
    });
    const holder = directoryHolderOf(
      directoryRow({
        directory: 'ca-san-bernardino-local-directory',
        unit: {
          state: 'CA',
          name: 'Crestline Water District',
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        seat: 'Division 1',
        holder: holderName('Old Incumbent'),
        termEnd: '2028-12-01',
        selection: 'elected',
        sourceUrl: 'https://example.invalid/sb.html',
        quote: 'Crestline Water District | Director | Division 1 | Old Incumbent',
        readOn: '2026-12-29',
        asOf: '2026-10-06',
      }),
    );
    if (holder === null) throw new Error('expected directory holder');
    const placed = placeDirectoryRows({
      rows: [holder],
      units: [unit],
      offices: [
        {
          slug: 'ca-sb-crestline-div-1',
          jurisdictionKey: unit.source_key,
          officeTypeId: 'special-district-other',
          seats: 1,
          label: 'Division 1',
          title: 'Crestline Water District Director Division 1',
        },
      ],
      certifiedWinners: new Map([
        [
          'ca-sb-crestline-div-1',
          [
            {
              electionDate: '2026-11-03',
              first: 'New',
              middle: null,
              last: 'Winner',
              suffix: null,
            },
          ],
        ],
      ]),
      outcomes: { 'ca-san-bernardino-local-directory': 'ok' },
      checkedAt: '2026-12-29T00:00:00.000Z',
      today: '2026-12-29',
    });

    expect(placed.holdings).toHaveLength(0);
    expect(placed.counts['not_current']).toBe(1);
  });
});
