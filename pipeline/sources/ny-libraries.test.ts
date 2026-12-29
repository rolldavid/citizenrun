import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOfficeSchema, looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../stages/expand/board-sizes.ts';
import { OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  NY_STATE_LIBRARY_DISTRICTS,
  buildNyLibraryDirectoryRows,
  buildNyLibraryTrusteeRows,
  loadNyLibraries,
  parseNyLibraryTrusteesHtml,
  parseNyStateLibraryDirectoryHtml,
  readNyStateLibraryDistricts,
} from './ny-libraries.ts';

const FIXTURES_DIR = join(repoRoot(), 'pipeline', 'sources', '__fixtures__', 'ny-libraries');

async function loadFixtureHtml(filename: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES_DIR, filename));
  const text = Buffer.from(bytes).toString('utf8');
  expect(looksPersonal(text), filename).toBe(false);
  return text;
}

describe('ny-libraries', () => {
  it('loads all 207 NY library districts matching data/templates/ny/special-districts.yaml 1-to-1 with zero PII', async () => {
    const libraries = await loadNyLibraries();
    expect(libraries).toHaveLength(207);

    const sdYaml = await readFile(
      join(repoRoot(), 'data', 'templates', 'ny', 'special-districts.yaml'),
      'utf8',
    );
    const templateKeys = new Set([...sdYaml.matchAll(/census:\d{6}/g)].map((m) => m[0]));
    const tableKeys = new Set(libraries.map((l) => l.censusKey));
    expect(tableKeys).toEqual(templateKeys);

    // Clifton Park Library District (census:192803) is appointed by town boards -> elected: false
    const cliftonPark = libraries.find((l) => l.censusKey === 'census:192803');
    expect(cliftonPark?.elected).toBe(false);
    expect(cliftonPark?.boardSizeVerified).toBe(false);

    // Repaired printed board sizes (Ossining = 7, Albany = 9, Guilderland = 9)
    expect(libraries.find((l) => l.censusKey === 'census:191034')?.trusteesChecked).toBe(7);
    expect(libraries.find((l) => l.censusKey === 'census:221110')?.trusteesChecked).toBe(9);
    expect(libraries.find((l) => l.censusKey === 'census:211942')?.trusteesChecked).toBe(9);

    // Every siteUrl and trusteePageUrl is valid https with no truncated hostnames and no personal data
    for (const entry of libraries) {
      expect(looksPersonal(entry.name)).toBe(false);
      if (entry.siteUrl !== null) {
        const parsed = new URL(entry.siteUrl);
        expect(parsed.protocol).toBe('https:');
        expect(parsed.hostname).toMatch(/\.(?:org|com|net|edu|gov|info|us)$/u);
      }
      if (entry.trusteePageUrl !== null) {
        const parsed = new URL(entry.trusteePageUrl);
        expect(parsed.protocol).toBe('https:');
      }
    }

    expect(libraries.filter((l) => l.trusteePageUrl !== null).length).toBe(98);
    expect(libraries.filter((l) => l.boardSizeVerified).length).toBe(150);
  });

  it('graduates verified NY library placeholders, repairs Ossining/Albany/Guilderland, and removes appointed Clifton Park', async () => {
    const allSizes = await loadVerifiedBoardSizes();
    const ny = verifiedBoardSizesForState(allSizes, 'NY');

    // Repaired printed charter/bylaw board sizes (superseding earlier name-count entries)
    expect(ny.sizes.get('census:191034|special-district-other')?.seats).toBe(7);
    expect(ny.sizes.get('census:221110|special-district-other')?.seats).toBe(9);
    expect(ny.sizes.get('census:211942|special-district-other')?.seats).toBe(9);
    expect(ny.sizes.get('census:221110|special-district-other')?.quote).toContain('nine-member');
    expect(ny.sizes.get('census:191034|special-district-other')?.quote).toContain('seven trustees');

    // Newly grounded official library districts
    expect(ny.sizes.get('census:153137|special-district-other')?.seats).toBe(12);
    expect(ny.sizes.get('census:153137|special-district-other')?.arrangement).toBe('district');
    expect(ny.sizes.get('census:221341|special-district-other')?.seats).toBe(5);
    expect(ny.sizes.get('census:215385|special-district-other')?.seats).toBe(7);
    expect(ny.sizes.get('census:243405|special-district-other')?.seats).toBe(7);
    expect(ny.sizes.get('census:202240|special-district-other')?.seats).toBe(5);
    expect(ny.sizes.get('census:153207|special-district-other')?.seats).toBe(7);
    expect(ny.sizes.get('census:109874|special-district-other')?.seats).toBe(7);
    expect(ny.sizes.get('census:221350|special-district-other')?.seats).toBe(9);
    expect(ny.sizes.get('census:244714|special-district-other')?.seats).toBe(9);
    expect(ny.sizes.get('census:221363|special-district-other')?.seats).toBe(5);
    expect(ny.sizes.get('census:202255|special-district-other')?.seats).toBe(5);

    expect(ny.sizes.get('census:221337|special-district-other')?.seats).toBe(9);
    expect(ny.removals.get('census:192803|special-district-other')?.reason).toBe(
      'appointed_not_elected',
    );
    // Partial/uncertain counts (< 5) without printed board sizes remain excluded
    expect(ny.sizes.get('census:153300|special-district-other')).toBeUndefined();
    expect(ny.sizes.get('census:153003|special-district-other')).toBeUndefined();

    const nyLibSizes = [...ny.sizes.values()].filter(
      (s) => s.officeTypeId === 'special-district-other',
    );
    expect(nyLibSizes.length).toBeGreaterThanOrEqual(150);

    const makePlaceholder = (slug: string, unitKey: string, title: string) =>
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        district_key: `county_approx:${unitKey}`,
        office_type_id: 'special-district-other',
        title,
        placeholder: true,
        seats: 1,
        body_size: null,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: null,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
      });

    const makeRef = (slug: string, unitKey: string) =>
      OfficeRefRowSchema.parse({
        slug,
        identity: `${unitKey}|special-district-other|county_approx:${unitKey}`,
        origin: 's04-expand',
        template_key: null,
        office_type_id: 'special-district-other',
        jurisdiction_key: unitKey,
        jurisdiction_kind: 'special_district',
        district_key: `county_approx:${unitKey}`,
        county_geoid: '36001',
        party: null,
        party_selection: null,
        partisan: false,
        schedule: null,
        track_set: null,
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: null,
        term_years: null,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: null,
      });

    const applied = applyVerifiedBoardSizes({
      data: ny,
      offices: [
        makePlaceholder('ny-albany-public-library', 'census:221110', 'Albany Public Library'),
        makePlaceholder('ny-ossining-public-library', 'census:191034', 'Ossining Public Library'),
        makePlaceholder(
          'ny-clifton-park-library-district',
          'census:192803',
          'Clifton Park Library District',
        ),
      ],
      officeRefs: [
        makeRef('ny-albany-public-library', 'census:221110'),
        makeRef('ny-ossining-public-library', 'census:191034'),
        makeRef('ny-clifton-park-library-district', 'census:192803'),
      ],
      officePowers: [],
      checkedAt: '2026-12-27T12:00:00.000Z',
    });

    expect(applied.sized).toBe(2);
    expect(applied.removed).toBe(1);
    expect(applied.offices).toHaveLength(2);
    expect(applied.offices.find((o) => o.slug === 'ny-albany-public-library')).toMatchObject({
      placeholder: false,
      seats: 9,
      body_size: 9,
    });
    expect(applied.offices.find((o) => o.slug === 'ny-ossining-public-library')).toMatchObject({
      placeholder: false,
      seats: 7,
      body_size: 7,
    });
  });

  it('emits zero-PII DirectoryRows with unitSite, bodyPage, and bodySize while skipping appointed & refused sites', async () => {
    const libraries = await loadNyLibraries();
    const rows = buildNyLibraryDirectoryRows(libraries, '2026-12-27');
    expect(rows.length).toBeGreaterThanOrEqual(140);
    // Appointed Clifton Park, HTTP-refused Baldwin, and robots.txt-refused Sayville must never appear
    expect(rows.some((r) => r.unit.name === 'Clifton Park Library District')).toBe(false);
    expect(rows.some((r) => r.unit.name === 'Baldwin Public Library')).toBe(false);
    expect(rows.some((r) => r.unit.name === 'Sayville Library')).toBe(false);

    const albany = rows.find((r) => r.unit.name === 'Albany Public Library');
    expect(albany).toMatchObject({
      directory: NY_STATE_LIBRARY_DISTRICTS.key,
      unit: {
        state: 'NY',
        name: 'Albany Public Library',
        kind: 'special_district',
        county: 'Albany County',
      },
      bodySize: 9,
      unitSite: 'https://www.albanypubliclibrary.org/',
      bodyPage: 'https://www.albanypubliclibrary.org/about/board-of-trustees/',
    });

    const ossining = rows.find((r) => r.unit.name === 'Ossining Public Library');
    expect(ossining?.bodySize).toBe(7);

    const read = await readNyStateLibraryDistricts({ today: '2026-12-27' });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(NY_STATE_LIBRARY_DISTRICTS.key);
      expect(read.rows.length).toBe(rows.length);
      expect(read.counts.droppedContact).toBe(0);
    }
  });

  it('parses the live New York State Library public library directory fixture cleanly with zero PII', async () => {
    const html = await loadFixtureHtml('nysl-school-district-page0.html');
    const page = parseNyStateLibraryDirectoryHtml(html, 'public_school_district');

    expect(page.totalResults).toBe(168);
    expect(page.hasNextPage).toBe(true);
    expect(page.entries).toHaveLength(5);
    expect(page.entries[0]).toEqual({
      name: 'Albany Public Library',
      county: 'Albany',
      directoryType: 'public_school_district',
      librarySystem: 'Upper Hudson Library System',
      schoolDistrict: 'Albany City Sd',
      websiteUrl: 'https://www.albanypubliclibrary.org/',
    });
    expect(page.entries[1]?.name).toBe('Albert Wisner Public Library');
    expect(page.entries[1]?.county).toBe('Orange');
  });

  it('parses 7 real official NY library trustee page fixtures, preferring printed board size over seated name count', async () => {
    // 1. Ossining: printed 7 trustees, 6 currently seated (1 vacant seat not printed as a row)
    const ossining = parseNyLibraryTrusteesHtml(await loadFixtureHtml('ossining-trustees.html'));
    expect(ossining.printedBoardSize).toBe(7);
    expect(ossining.effectiveBoardSize).toBe(7);
    expect(ossining.trustees).toHaveLength(6);
    expect(ossining.trustees.find((t) => t.name === 'Amanda Curley')).toMatchObject({
      role: 'President',
      termEnd: '2028-06-30',
    });

    // 2. Albany: printed 9-member board, 8 seated + 1 explicit Vacant row; ignores Former Trustee in photo caption
    const albany = parseNyLibraryTrusteesHtml(await loadFixtureHtml('albany-trustees.html'));
    expect(albany.printedBoardSize).toBe(9);
    expect(albany.vacantSeats).toBe(1);
    expect(albany.effectiveBoardSize).toBe(9);
    expect(albany.trustees).toHaveLength(8);
    expect(albany.trustees.some((t) => t.name.includes('Shaniqua Jackson'))).toBe(false);
    expect(albany.trustees.find((t) => t.name === 'Paige Allen')).toMatchObject({
      role: 'President',
      termEnd: '2029-06-30',
    });

    // 3. Cornwall: printed 7 members, 7 seated trustees; excludes non-trustee Treasurer line
    const cornwall = parseNyLibraryTrusteesHtml(await loadFixtureHtml('cornwall-trustees.html'));
    expect(cornwall.printedBoardSize).toBe(7);
    expect(cornwall.effectiveBoardSize).toBe(7);
    expect(cornwall.trustees).toHaveLength(7);
    expect(cornwall.trustees.some((t) => t.name === 'Allison Barry')).toBe(false);
    expect(cornwall.trustees.find((t) => t.name === 'Christopher DeFilippi')).toMatchObject({
      role: 'President',
      termEnd: '2029-06-30',
    });

    // 4. Huntington: printed 5-member board, 5 seated trustees with full term dates
    const huntington = parseNyLibraryTrusteesHtml(
      await loadFixtureHtml('huntington-trustees.html'),
    );
    expect(huntington.printedBoardSize).toBe(5);
    expect(huntington.effectiveBoardSize).toBe(5);
    expect(huntington.trustees).toHaveLength(5);
    expect(huntington.trustees.find((t) => t.name === 'Sam Sowyrda')).toMatchObject({
      role: 'President',
      termEnd: '2028-06-30',
    });

    // 5. Fairport: printed 5 residents, 5 seated trustees in stacked card layout
    const fairport = parseNyLibraryTrusteesHtml(await loadFixtureHtml('fairport-trustees.html'));
    expect(fairport.printedBoardSize).toBe(5);
    expect(fairport.effectiveBoardSize).toBe(5);
    expect(fairport.trustees).toHaveLength(5);
    expect(fairport.trustees.find((t) => t.name === 'Jackie Slifkin')).toMatchObject({
      role: 'President',
      termEnd: '2028-06-30',
    });

    // 6. Pearl River: printed 7 elected trustees in HTML table; excludes Library Director row
    const pearlRiver = parseNyLibraryTrusteesHtml(
      await loadFixtureHtml('pearl-river-trustees.html'),
    );
    expect(pearlRiver.printedBoardSize).toBe(7);
    expect(pearlRiver.effectiveBoardSize).toBe(7);
    expect(pearlRiver.trustees).toHaveLength(7);
    expect(pearlRiver.trustees.some((t) => t.name === 'Nancy Shah')).toBe(false);
    expect(pearlRiver.trustees.find((t) => t.name === 'Eric Sharrin')).toMatchObject({
      role: 'President',
    });

    // 7. Northern Onondaga Public Library District: printed 12 positions, 12 seated trustees (excludes non-trustee Treasurer)
    const nopl = parseNyLibraryTrusteesHtml(await loadFixtureHtml('nopl-trustees.html'));
    expect(nopl.printedBoardSize).toBe(12);
    expect(nopl.effectiveBoardSize).toBe(12);
    expect(nopl.trustees).toHaveLength(12);
    expect(nopl.trustees.some((t) => t.name === 'Karen Crandall')).toBe(false);
    expect(nopl.trustees.find((t) => t.name === 'Wayne Chase')?.role).toBe('President');

    // Convert parsed Albany trustees to zero-PII DirectoryRows
    const albanyRows = buildNyLibraryTrusteeRows(
      albany,
      {
        name: 'Albany Public Library',
        county: 'Albany County',
        siteUrl: 'https://www.albanypubliclibrary.org/',
        trusteePageUrl: 'https://www.albanypubliclibrary.org/about/board-of-trustees/',
        elected: true,
      },
      '2026-12-27',
    );
    expect(albanyRows).toHaveLength(8);
    expect(albanyRows[0]).toMatchObject({
      officeTitle: 'Library Trustee',
      bodySize: 9,
      selection: 'elected',
      holder: { first: 'Paige', last: 'Allen' },
    });
  });
});
