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
import {
  NY_STATE_LIBRARY_DISTRICTS,
  buildNyLibraryDirectoryRows,
  loadNyLibraries,
  readNyStateLibraryDistricts,
} from './ny-libraries.ts';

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

    expect(libraries.filter((l) => l.trusteePageUrl !== null).length).toBe(88);
    expect(libraries.filter((l) => l.boardSizeVerified).length).toBe(139);
  });

  it('graduates verified NY library placeholders and removes appointed Clifton Park via board-size-rules/ny-libraries.yaml', async () => {
    const allSizes = await loadVerifiedBoardSizes();
    const ny = verifiedBoardSizesForState(allSizes, 'NY');

    // Albany Public Library (8 verified seats) and Clifton Park removal
    expect(ny.sizes.get('census:221110|special-district-other')?.seats).toBe(8);
    expect(ny.sizes.get('census:221337|special-district-other')?.seats).toBe(9);
    expect(ny.removals.get('census:192803|special-district-other')?.reason).toBe(
      'appointed_not_elected',
    );
    // Partial/uncertain counts (< 5) are excluded so no library board is under-sized
    expect(ny.sizes.get('census:153300|special-district-other')).toBeUndefined();
    expect(ny.sizes.get('census:153003|special-district-other')).toBeUndefined();

    const nyLibSizes = [...ny.sizes.values()].filter(
      (s) => s.officeTypeId === 'special-district-other',
    );
    expect(nyLibSizes.length).toBeGreaterThanOrEqual(139);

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
        makePlaceholder(
          'ny-clifton-park-library-district',
          'census:192803',
          'Clifton Park Library District',
        ),
      ],
      officeRefs: [
        makeRef('ny-albany-public-library', 'census:221110'),
        makeRef('ny-clifton-park-library-district', 'census:192803'),
      ],
      officePowers: [],
      checkedAt: '2026-12-26T12:00:00.000Z',
    });

    expect(applied.sized).toBe(1);
    expect(applied.removed).toBe(1);
    expect(applied.offices).toHaveLength(1);
    expect(applied.offices[0]?.slug).toBe('ny-albany-public-library');
    expect(applied.offices[0]?.placeholder).toBe(false);
    expect(applied.offices[0]?.seats).toBe(8);
    expect(applied.offices[0]?.body_size).toBe(8);
  });

  it('emits zero-PII DirectoryRows with unitSite, bodyPage, and bodySize while skipping appointed & refused sites', async () => {
    const libraries = await loadNyLibraries();
    const rows = buildNyLibraryDirectoryRows(libraries, '2026-12-26');
    expect(rows.length).toBeGreaterThanOrEqual(140);
    // Appointed Clifton Park and refused Baldwin Public Library must never appear
    expect(rows.some((r) => r.unit.name === 'Clifton Park Library District')).toBe(false);
    expect(rows.some((r) => r.unit.name === 'Baldwin Public Library')).toBe(false);

    const albany = rows.find((r) => r.unit.name === 'Albany Public Library');
    expect(albany).toMatchObject({
      directory: NY_STATE_LIBRARY_DISTRICTS.key,
      unit: {
        state: 'NY',
        name: 'Albany Public Library',
        kind: 'special_district',
        county: 'Albany County',
      },
      bodySize: 8,
      unitSite: 'https://www.albanypubliclibrary.org/',
      bodyPage: 'https://www.albanypubliclibrary.org/about/board-of-trustees/',
    });

    const read = await readNyStateLibraryDistricts({ today: '2026-12-26' });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(NY_STATE_LIBRARY_DISTRICTS.key);
      expect(read.rows.length).toBe(rows.length);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
