import { join } from 'node:path';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  mergeVerifiedBoardSizesFiles,
  verifiedBoardSizesForState,
} from './board-sizes.ts';

function sampleOffice(overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: 'ny-fixture-town-board',
    slug: 'ny-fixture-town-board',
    jurisdiction_key: 'census:100001',
    district_key: 'tiger:cousub:3600100001',
    office_type_id: 'township-board',
    title: 'Fixture town Council',
    placeholder: true,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: true,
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
    ...overrides,
  });
}

function sampleRef(overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'ny-fixture-town-board',
    identity: 'census:100001|town-board|tiger:cousub:3600100001',
    origin: 's04-expand',
    template_key: 'town-board',
    office_type_id: 'township-board',
    jurisdiction_key: 'census:100001',
    jurisdiction_kind: 'township',
    district_key: 'tiger:cousub:3600100001',
    county_geoid: '36001',
    party: null,
    party_selection: null,
    partisan: true,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 5000,
    ...overrides,
  });
}

describe('verified board sizes', () => {
  it('loads data/verified-board-sizes.yaml and data/board-size-rules/*.yaml cleanly with zero uncitable hosts', async () => {
    const file = await loadVerifiedBoardSizes();
    expect(file.sizes.length).toBeGreaterThanOrEqual(14476);
    expect(file.removals.length).toBeGreaterThanOrEqual(259);
    expect(
      file.sizes.filter((r) => r.state === 'PA' && r.office_type_id === 'county-row-other').length,
    ).toBe(2001);
    expect(
      file.sizes.filter((r) => r.state === 'IA' && r.office_type_id === 'county-commission').length,
    ).toBe(95);
    expect(file.removals.filter((r) => r.reason === 'chosen_by_the_board').length).toBe(63);
    // Vancouver, Olympia, and Washougal elect their mayors directly and must never be removed.
    for (const unitKey of ['census:176816', 'census:176884', 'census:187881']) {
      expect(
        file.removals.some(
          (r) => r.state === 'WA' && r.unit_key === unitKey && r.office_type_id === 'mayor',
        ),
        unitKey,
      ).toBe(false);
    }
    // Olympia and Washougal adjust their 7-seat councils to 6 non-mayor seats.
    for (const unitKey of ['census:176884', 'census:187881']) {
      const council = file.sizes.find(
        (r) => r.state === 'WA' && r.unit_key === unitKey && r.office_type_id === 'city-council',
      );
      expect(council?.seats, unitKey).toBe(6);
      expect(council?.adjust_for_elected_mayor, unitKey).toBe(true);
    }
    // Private municipal association rows from mma.org must never appear in verified board sizes.
    expect(file.sources.some((src) => new URL(src.url).hostname.endsWith('mma.org'))).toBe(false);
    expect(
      file.sizes.filter((r) => r.state === 'MA' && r.basis !== 'charter_or_official_record'),
    ).toEqual([]);

    const sources = await loadSources();
    const uncitable = new Set(
      sources
        .filter((row) => row.forbidden && !(row.mode === 'manual' && row.owner_item !== undefined))
        .flatMap((row) => sourceHosts(row)),
    );
    for (const src of file.sources) {
      const host = new URL(src.url).hostname;
      expect(
        [...uncitable].some((h) => host === h || host.endsWith(`.${h}`)),
        src.url,
      ).toBe(false);
    }
    // Never uses failed state defaults in NC, AL, or AZ.
    expect(
      file.sizes.filter(
        (r) =>
          (r.state === 'NC' || r.state === 'AL' || r.state === 'AZ') &&
          (r.basis === 'statute_fixed' || r.basis === 'statute_strong_default'),
      ),
    ).toEqual([]);
    // Verified councils whose listed size includes the mayor are flagged with mayor_in_number.
    expect(file.sizes.filter((r) => r.state === 'NC' && r.mayor_in_number === true)).toHaveLength(
      439,
    );
    expect(file.sizes.filter((r) => r.state === 'GA' && r.mayor_in_number === true)).toHaveLength(
      388,
    );
    expect(file.sizes.filter((r) => r.state === 'OK' && r.mayor_in_number === true)).toHaveLength(
      53,
    );
    expect(file.sizes.filter((r) => r.state === 'VA' && r.mayor_in_number === true)).toHaveLength(
      20,
    );
  });

  it('flags every row whose derived_from or quote states + 1 mayor with mayor_in_number: true', async () => {
    const file = await loadVerifiedBoardSizes();
    const plusOneMayor = /\+\s*1\b[^)]*mayor/i;
    const missing = file.sizes.filter((row) => {
      const sourceQuote = file.sources[row.source]?.quote ?? '';
      const text = `${row.derived_from ?? ''} ${sourceQuote}`;
      return plusOneMayor.test(text) && row.mayor_in_number !== true;
    });
    expect(missing.map((row) => `${row.state}|${row.unit_key}|${row.office_type_id}`)).toEqual([]);
  });

  it('graduates matching unsized offices, removes obsolete blanks, and never alters sized offices', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          {
            url: 'https://legislation.nysenate.gov/pdf/laws/TWN20/',
            quote: 'four town council members',
          },
        ],
        sizes: [
          {
            state: 'NY',
            unit_key: 'census:100001',
            office_type_id: 'township-board',
            seats: 4,
            basis: 'statute_strong_default',
            source: 0,
          },
          {
            state: 'NY',
            unit_key: 'census:100003',
            office_type_id: 'township-board',
            seats: 4,
            basis: 'statute_strong_default',
            source: 0,
          },
        ],
        removals: [
          {
            state: 'NY',
            unit_key: 'census:100002',
            office_type_id: 'school-board',
            reason: 'appointed_not_elected',
            source_url: 'https://legislation.nysenate.gov/pdf/laws/EDN2553/',
          },
        ],
      },
      'NY',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-24T00:00:00.000Z',
      offices: [
        sampleOffice(),
        sampleOffice({
          source_key: 'ny-appointed-school',
          slug: 'ny-appointed-school',
          jurisdiction_key: 'census:100002',
          office_type_id: 'school-board',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'ny-already-sized',
          slug: 'ny-already-sized',
          jurisdiction_key: 'census:100003',
          placeholder: false,
          seats: 6,
          body_size: 6,
        }),
      ],
      officeRefs: [
        sampleRef(),
        sampleRef({
          slug: 'ny-appointed-school',
          jurisdiction_key: 'census:100002',
          office_type_id: 'school-board',
        }),
        sampleRef({
          slug: 'ny-already-sized',
          jurisdiction_key: 'census:100003',
          seats: 6,
          body_size: 6,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(1);
    expect(out.removed).toBe(1);
    expect(out.offices.map((o) => [o.slug, o.placeholder, o.seats, o.body_size])).toEqual([
      ['ny-fixture-town-board', false, 4, 4],
      ['ny-already-sized', false, 6, 6],
    ]);
    expect(out.officeRefs.map((r) => [r.slug, r.seats, r.body_size])).toEqual([
      ['ny-fixture-town-board', 4, 4],
      ['ny-already-sized', 6, 6],
    ]);
  });

  it('supports derived_from rows without pretending a derivation note is a verbatim quote', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          { url: 'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/44/00.071.014.000..HTM' },
        ],
        sizes: [
          {
            state: 'PA',
            unit_key: 'census:174189',
            office_type_id: 'county-row-other',
            seats: 1,
            basis: 'statute_fixed',
            source: 0,
            derived_from: '44 Pa.C.S. 7114(a): second class township elects one constable',
            arrangement: 'at_large',
            grade: 'A',
          },
        ],
        removals: [],
      },
      'PA',
    );
    const entry = data.sizes.get('census:174189|county-row-other');
    expect(entry?.quote).toBeNull();
    expect(entry?.derivedFrom).toBe(
      '44 Pa.C.S. 7114(a): second class township elects one constable',
    );
    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'pa-reading-constable',
          slug: 'pa-reading-constable',
          jurisdiction_key: 'census:174189',
          office_type_id: 'county-row-other',
          placeholder: true,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'pa-reading-constable',
          jurisdiction_key: 'census:174189',
          office_type_id: 'county-row-other',
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(1);
    expect(out.offices[0]?.seats).toBe(1);
    expect(out.offices[0]?.field_meta.seats?.quote).toBeNull();
  });

  it('clears seats_known when graduating an unsized office to multiple seats', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/board' }],
        sizes: [
          {
            state: 'AL',
            unit_key: 'census:010001',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'statute_fixed',
            source: 0,
            derived_from: 'The council consists of five members.',
            arrangement: 'at_large',
            grade: 'A',
          },
        ],
        removals: [],
      },
      'AL',
    );
    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'al-fixture-city-council',
          slug: 'al-fixture-city-council',
          jurisdiction_key: 'census:010001',
          office_type_id: 'city-council',
          placeholder: false,
          seats: 1,
          body_size: null,
          seats_known: false,
          seat_count_known: false,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'al-fixture-city-council',
          jurisdiction_key: 'census:010001',
          office_type_id: 'city-council',
          seats: 1,
          body_size: null,
          seat_count_known: false,
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(1);
    expect(out.offices[0]?.seats).toBe(5);
    expect(out.offices[0]?.body_size).toBe(5);
    expect(out.offices[0]?.seats_known).toBeUndefined();
    expect(out.offices[0]?.seat_count_known).toBeUndefined();
  });

  it('does not double-count seats when district offices sit beside an unsized whole-body board', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/board' }],
        sizes: [
          {
            state: 'NC',
            unit_key: 'census:370001',
            office_type_id: 'county-commission',
            seats: 5,
            basis: 'official_source',
            source: 0,
            derived_from: 'Five commissioners.',
            arrangement: 'mixed',
            grade: 'A',
          },
        ],
        removals: [],
      },
      'NC',
    );
    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'nc-fixture-county-board-of-commissioners',
          slug: 'nc-fixture-county-board-of-commissioners',
          jurisdiction_key: 'census:370001',
          office_type_id: 'county-commission',
          placeholder: false,
          seats: 1,
          body_size: null,
          seats_known: false,
          seat_count_known: false,
        }),
        sampleOffice({
          source_key: 'nc-fixture-county-board-of-commissioners-district-1',
          slug: 'nc-fixture-county-board-of-commissioners-district-1',
          jurisdiction_key: 'census:370001',
          office_type_id: 'county-commission',
          placeholder: false,
          seats: 1,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'nc-fixture-county-board-of-commissioners',
          jurisdiction_key: 'census:370001',
          office_type_id: 'county-commission',
          seats: 1,
          body_size: null,
          seat_count_known: false,
        }),
        sampleRef({
          slug: 'nc-fixture-county-board-of-commissioners-district-1',
          jurisdiction_key: 'census:370001',
          office_type_id: 'county-commission',
          seats: 1,
          body_size: null,
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(0);
    expect(out.offices[0]?.seats).toBe(1);
    expect(out.offices[0]?.seats_known).toBe(false);
  });

  it('refuses a council size with includes_mayor when the unit has an elected mayor, and allows it when the mayor blank is removed', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/charter' }],
        sizes: [
          {
            state: 'MO',
            unit_key: 'census:168001',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'census_1992',
            source: 0,
            as_of: 1992,
            includes_mayor: true,
            grade: 'B',
          },
          {
            state: 'MO',
            unit_key: 'census:168002',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'official_source',
            source: 0,
            includes_mayor: true,
            grade: 'A',
          },
        ],
        removals: [
          {
            state: 'MO',
            unit_key: 'census:168002',
            office_type_id: 'mayor',
            reason: 'chosen_by_the_board',
            source_url: 'https://example.gov/statute',
          },
        ],
      },
      'MO',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'mo-u1-mayor',
          slug: 'mo-u1-mayor',
          jurisdiction_key: 'census:168001',
          office_type_id: 'mayor',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'mo-u1-council',
          slug: 'mo-u1-council',
          jurisdiction_key: 'census:168001',
          office_type_id: 'city-council',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'mo-u2-mayor',
          slug: 'mo-u2-mayor',
          jurisdiction_key: 'census:168002',
          office_type_id: 'mayor',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'mo-u2-council',
          slug: 'mo-u2-council',
          jurisdiction_key: 'census:168002',
          office_type_id: 'city-council',
          placeholder: true,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'mo-u1-mayor',
          jurisdiction_key: 'census:168001',
          office_type_id: 'mayor',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'mo-u1-council',
          jurisdiction_key: 'census:168001',
          office_type_id: 'city-council',
        }),
        sampleRef({
          slug: 'mo-u2-mayor',
          jurisdiction_key: 'census:168002',
          office_type_id: 'mayor',
        }),
        sampleRef({
          slug: 'mo-u2-council',
          jurisdiction_key: 'census:168002',
          office_type_id: 'city-council',
        }),
      ],
      officePowers: [],
    });

    expect(out.skippedMayorOverlap).toBe(1);
    expect(out.removed).toBe(1);
    expect(out.sized).toBe(1);
    expect(out.offices.map((o) => [o.slug, o.placeholder, o.seats])).toEqual([
      ['mo-u1-mayor', false, 1],
      ['mo-u1-council', true, 1],
      ['mo-u2-council', false, 5],
    ]);
  });

  it('merges supplementary board-size rule files while preserving base precedence and remapping sources', () => {
    const merged = mergeVerifiedBoardSizesFiles(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/base' }],
        sizes: [
          {
            state: 'IA',
            unit_key: 'census:104307',
            office_type_id: 'county-commission',
            seats: 5,
            basis: 'official_source',
            source: 0,
          },
        ],
        removals: [],
      },
      [
        {
          schema_version: 1,
          sources: [{ url: 'https://example.gov/extra' }],
          sizes: [
            {
              state: 'IA',
              unit_key: 'census:104307',
              office_type_id: 'county-commission',
              seats: 3,
              basis: 'official_source',
              source: 0,
            },
            {
              state: 'IA',
              unit_key: 'census:104312',
              office_type_id: 'county-commission',
              seats: 3,
              basis: 'official_source',
              source: 0,
            },
          ],
          removals: [
            {
              state: 'MO',
              unit_key: 'census:168782',
              office_type_id: 'mayor',
              reason: 'chosen_by_the_board',
              source_url: 'https://example.gov/mo',
            },
          ],
        },
      ],
    );

    expect(merged.sources).toEqual([
      { url: 'https://example.gov/base' },
      { url: 'https://example.gov/extra' },
    ]);
    expect(merged.sizes).toHaveLength(2);
    expect(merged.sizes[0]?.seats).toBe(5);
    expect(merged.sizes[0]?.source).toBe(0);
    expect(merged.sizes[1]?.seats).toBe(3);
    expect(merged.sizes[1]?.source).toBe(1);
    expect(merged.removals).toHaveLength(1);
  });

  it('refuses a chosen_by_the_board mayor removal when official results or overrides name a mayor contest', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          { url: 'https://results.vote.wa.gov/results/20251104/export/20251104_allcounties.csv' },
        ],
        sizes: [
          {
            state: 'WA',
            unit_key: 'census:176816',
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            includes_mayor: true,
            grade: 'B',
          },
        ],
        removals: [
          {
            state: 'WA',
            unit_key: 'census:176816',
            office_type_id: 'mayor',
            reason: 'chosen_by_the_board',
            source_url: 'https://mrsc.org/research-tools/washington-city-and-town-profiles',
          },
        ],
      },
      'WA',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      electedMayorUnits: new Set(['census:176816']),
      offices: [
        sampleOffice({
          source_key: 'wa-vancouver-city-mayor',
          slug: 'wa-vancouver-city-mayor',
          jurisdiction_key: 'census:176816',
          office_type_id: 'mayor',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'wa-vancouver-city-council',
          slug: 'wa-vancouver-city-council',
          jurisdiction_key: 'census:176816',
          office_type_id: 'city-council',
          placeholder: true,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'wa-vancouver-city-mayor',
          jurisdiction_key: 'census:176816',
          office_type_id: 'mayor',
        }),
        sampleRef({
          slug: 'wa-vancouver-city-council',
          jurisdiction_key: 'census:176816',
          office_type_id: 'city-council',
        }),
      ],
      officePowers: [],
    });

    expect(out.removed).toBe(0);
    expect(out.skippedBoardChosenMayor).toBe(1);
    expect(out.skippedMayorOverlap).toBe(1);
    expect(out.offices.map((o) => o.slug)).toEqual([
      'wa-vancouver-city-mayor',
      'wa-vancouver-city-council',
    ]);
  });

  it('adjusts an already-sized council down by one seat when adjust_for_elected_mayor is set and mayor is elected', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          { url: 'https://results.vote.wa.gov/results/20231107/export/20231107_allcounties.csv' },
        ],
        sizes: [
          {
            state: 'WA',
            unit_key: 'census:176884',
            office_type_id: 'city-council',
            seats: 6,
            basis: 'charter_or_official_record',
            source: 0,
            adjust_for_elected_mayor: true,
            grade: 'A',
          },
        ],
        removals: [],
      },
      'WA',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'wa-olympia-city-mayor',
          slug: 'wa-olympia-city-mayor',
          jurisdiction_key: 'census:176884',
          office_type_id: 'mayor',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'wa-olympia-city-council',
          slug: 'wa-olympia-city-council',
          jurisdiction_key: 'census:176884',
          office_type_id: 'city-council',
          placeholder: false,
          seats: 7,
          body_size: 7,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'wa-olympia-city-mayor',
          jurisdiction_key: 'census:176884',
          office_type_id: 'mayor',
        }),
        sampleRef({
          slug: 'wa-olympia-city-council',
          jurisdiction_key: 'census:176884',
          office_type_id: 'city-council',
          seats: 7,
          body_size: 7,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(1);
    const council = out.offices.find((o) => o.slug === 'wa-olympia-city-council');
    expect(council?.seats).toBe(6);
    expect(council?.body_size).toBe(6);
    const councilRef = out.officeRefs.find((r) => r.slug === 'wa-olympia-city-council');
    expect(councilRef?.seats).toBe(6);
    expect(councilRef?.body_size).toBe(6);
  });

  it('subtracts 1 when mayor_in_number is true and the unit has an elected mayor, and keeps seats unchanged otherwise', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://www.ncsbe.gov/results-data' }],
        sizes: [
          {
            state: 'NC',
            unit_key: 'census:110034',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'official_source',
            source: 0,
            arrangement: 'at_large',
            grade: 'A',
            mayor_in_number: true,
          },
          {
            state: 'NC',
            unit_key: 'census:110094',
            office_type_id: 'city-council',
            seats: 6,
            basis: 'official_source',
            source: 0,
            arrangement: 'at_large',
            grade: 'A',
            mayor_in_number: true,
          },
          {
            state: 'NC',
            unit_key: 'census:110999',
            office_type_id: 'city-council',
            seats: 1,
            basis: 'official_source',
            source: 0,
            arrangement: 'at_large',
            grade: 'A',
            mayor_in_number: true,
          },
        ],
        removals: [],
      },
      'NC',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        // Unit 110034 has an elected mayor -> 5 - 1 = 4 council seats.
        sampleOffice({
          source_key: 'nc-haw-river-mayor',
          slug: 'nc-haw-river-mayor',
          jurisdiction_key: 'census:110034',
          office_type_id: 'mayor',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'nc-haw-river-council',
          slug: 'nc-haw-river-council',
          jurisdiction_key: 'census:110034',
          office_type_id: 'city-council',
          placeholder: true,
        }),
        // Unit 110094 has NO separate mayor office -> stays at 6 (never lowered before mayor exists).
        sampleOffice({
          source_key: 'nc-taylortown-council',
          slug: 'nc-taylortown-council',
          jurisdiction_key: 'census:110094',
          office_type_id: 'city-council',
          placeholder: true,
        }),
        // Unit 110999 has seats: 1 with mayor -> floored at minimum 1.
        sampleOffice({
          source_key: 'nc-tiny-mayor',
          slug: 'nc-tiny-mayor',
          jurisdiction_key: 'census:110999',
          office_type_id: 'mayor',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'nc-tiny-council',
          slug: 'nc-tiny-council',
          jurisdiction_key: 'census:110999',
          office_type_id: 'city-council',
          placeholder: true,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'nc-haw-river-mayor',
          jurisdiction_key: 'census:110034',
          office_type_id: 'mayor',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'nc-haw-river-council',
          jurisdiction_key: 'census:110034',
          office_type_id: 'city-council',
        }),
        sampleRef({
          slug: 'nc-taylortown-council',
          jurisdiction_key: 'census:110094',
          office_type_id: 'city-council',
        }),
        sampleRef({
          slug: 'nc-tiny-mayor',
          jurisdiction_key: 'census:110999',
          office_type_id: 'mayor',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'nc-tiny-council',
          jurisdiction_key: 'census:110999',
          office_type_id: 'city-council',
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(3);
    expect(out.skippedMayorOverlap).toBe(0);
    expect(out.offices.map((o) => [o.slug, o.placeholder, o.seats, o.body_size])).toEqual([
      ['nc-haw-river-mayor', false, 1, 1],
      ['nc-haw-river-council', false, 4, 4],
      ['nc-taylortown-council', false, 6, 6],
      ['nc-tiny-mayor', false, 1, 1],
      ['nc-tiny-council', false, 1, 1],
    ]);
    expect(out.officeRefs.map((r) => [r.slug, r.seats, r.body_size])).toEqual([
      ['nc-haw-river-mayor', 1, 1],
      ['nc-haw-river-council', 4, 4],
      ['nc-taylortown-council', 6, 6],
      ['nc-tiny-mayor', 1, 1],
      ['nc-tiny-council', 1, 1],
    ]);
  });

  it('verifies Indiana council and school board size repairs, additions, and holds', async () => {
    const file = await loadVerifiedBoardSizes();
    const inSizes = file.sizes.filter((r) => r.state === 'IN');
    const byKey = new Map(inSizes.map((r) => [`${r.unit_key}|${r.office_type_id}`, r]));

    // Marion (6 district + 3 at-large = 9) and Westfield (5 district + 2 at-large = 7).
    expect(byKey.get('census:126025|city-council')?.seats).toBe(9);
    expect(byKey.get('census:204413|city-council')?.seats).toBe(7);

    // 24 open Indiana town councils sized by agreeing ballots and directory counts (92 seats total).
    const expectedTowns: readonly (readonly [string, number])[] = [
      ['census:125993', 3],
      ['census:163467', 5],
      ['census:163468', 3],
      ['census:190103', 5],
      ['census:163506', 3],
      ['census:163516', 3],
      ['census:126019', 5],
      ['census:163519', 3],
      ['census:163521', 3],
      ['census:204414', 3],
      ['census:103812', 3],
      ['census:163579', 3],
      ['census:163598', 5],
      ['census:163614', 3],
      ['census:163616', 5],
      ['census:163625', 7],
      ['census:193264', 3],
      ['census:163634', 5],
      ['census:126070', 5],
      ['census:163640', 3],
      ['census:103877', 5],
      ['census:163685', 3],
      ['census:163695', 3],
      ['census:163704', 3],
    ];
    let townSeatSum = 0;
    for (const [unitKey, seats] of expectedTowns) {
      const row = byKey.get(`${unitKey}|city-council`);
      expect(row?.seats, unitKey).toBe(seats);
      townSeatSum += row?.seats ?? 0;
    }
    expect(townSeatSum).toBe(92);

    // Three towns with four names on ballots and directory stay held open.
    for (const unitKey of ['census:125997', 'census:126034', 'census:204424']) {
      expect(byKey.get(`${unitKey}|city-council`), unitKey).toBeUndefined();
    }

    // Seven repaired Indiana school boards with 5 or 7 distinct winners across 2024 and 2026.
    const repairedSchools: readonly (readonly [string, number])[] = [
      ['census:179329', 7], // Penn-Harris-Madison
      ['census:179343', 7], // South Vermillion
      ['census:179238', 5], // Zionsville
      ['census:104265', 5], // Flat Rock Hawcreek
      ['census:249701', 5], // Borden-Henryville
      ['census:179247', 5], // Delaware
      ['census:210297', 5], // North White County
    ];
    for (const [unitKey, seats] of repairedSchools) {
      expect(byKey.get(`${unitKey}|school-board`)?.seats, unitKey).toBe(seats);
    }

    // Six boards with 4 winners stay held open (disproved 3-seat rows removed, no guessed size).
    for (const unitKey of [
      'census:179292', // Munster
      'census:116438', // Wes-Del
      'census:116462', // Whiting
      'census:104289', // Elwood
      'census:179313', // Central Noble
      'census:116500', // Southern Wells
    ]) {
      expect(byKey.get(`${unitKey}|school-board`), unitKey).toBeUndefined();
    }

    // La Porte and Fremont (8 winners including short terms) remain held unchanged.
    expect(byKey.get('census:185353|school-board')?.seats).toBe(5);
    expect(byKey.get('census:116489|school-board')?.seats).toBe(7);

    // 61 open school boards sized across matching 2022/2026 and 2024+2026 ballots (339 seats total).
    const openSchoolUnits: readonly (readonly [string, number])[] = [
      ['census:116443', 5],
      ['census:179299', 7],
      ['census:104266', 5],
      ['census:179270', 5],
      ['census:203130', 5],
      ['census:213013', 5],
      ['census:104280', 5],
      ['census:116465', 5],
      ['census:116437', 5],
      ['census:104271', 7],
      ['census:179347', 5],
      ['census:179261', 7],
      ['census:179267', 5],
      ['census:179322', 7],
      ['census:179300', 5],
      ['census:201751', 5],
      ['census:179246', 5],
      ['census:188235', 5],
      ['census:104286', 5],
      ['census:116488', 5],
      ['census:104287', 5],
      ['census:104285', 5],
      ['census:116466', 5],
      ['census:179244', 7],
      ['census:203129', 5],
      ['census:179305', 5],
      ['census:203142', 5],
      ['census:116480', 5],
      ['census:116473', 5],
      ['census:116498', 7],
      ['census:116463', 5],
      ['census:116449', 5],
      ['census:210272', 5],
      ['census:116451', 5],
      ['census:179312', 7],
      ['census:116453', 5],
      ['census:203131', 5],
      ['census:179306', 7],
      ['census:116477', 5],
      ['census:116467', 7],
      ['census:116469', 5],
      ['census:104283', 5],
      ['census:179308', 5],
      ['census:179257', 7],
      ['census:126532', 7],
      ['census:179335', 7],
      ['census:116470', 5],
      ['census:116435', 7],
      ['census:104293', 5],
      ['census:179336', 5],
      ['census:116450', 5],
      ['census:179237', 5],
      ['census:203134', 5],
      ['census:116496', 5],
      ['census:104291', 7],
      ['census:210295', 7],
      ['census:179301', 5],
      ['census:116468', 7],
      ['census:104278', 7],
      ['census:179266', 5],
      ['census:179286', 5],
    ];
    let openSchoolSeatSum = 0;
    for (const [unitKey, seats] of openSchoolUnits) {
      const row = byKey.get(`${unitKey}|school-board`);
      expect(row?.seats, unitKey).toBe(seats);
      openSchoolSeatSum += row?.seats ?? 0;
    }
    expect(openSchoolSeatSum).toBe(339);
    expect(inSizes.filter((r) => r.office_type_id === 'school-board')).toHaveLength(139);
    expect(inSizes.filter((r) => r.office_type_id === 'city-council')).toHaveLength(506);
  });

  it('restores template term_years with citation when graduating a placeholder office, and lets an explicit size-row term_years win', async () => {
    const utTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(join(repoRoot(), 'data', 'templates', 'ut')), 'ut'),
    );
    const schoolTypeIndex = utTemplate.government_types.findIndex(
      (g) => g.kind === 'school_district',
    );
    const schoolEntryIndex = utTemplate.government_types[schoolTypeIndex]?.offices.findIndex(
      (o) => o.key === 'local-board-of-education',
    );
    expect(schoolTypeIndex).toBeGreaterThanOrEqual(0);
    expect(schoolEntryIndex).toBeGreaterThanOrEqual(0);
    const termPath = `government_types.${String(schoolTypeIndex)}.offices.${String(schoolEntryIndex)}.term_years`;
    const templateOut: TemplateOutput = {
      schema_version: 1,
      state: 'UT',
      template: utTemplate,
      grounded: {
        [termPath]: {
          grounded: true,
          reason: 'grounded',
          checked_at: '2026-12-20T00:00:00.000Z',
          text_sha256: 'a'.repeat(64),
        },
      },
      checked_at: '2026-12-20T00:00:00.000Z',
    };

    const file = await loadVerifiedBoardSizes();
    const utData = verifiedBoardSizesForState(file, 'UT');
    const utSchoolRows = [...utData.sizes.values()].filter(
      (row) => row.officeTypeId === 'school-board',
    );
    expect(utSchoolRows).toHaveLength(37);
    expect(utSchoolRows.reduce((sum, row) => sum + row.seats, 0)).toBe(207);

    const offices = utSchoolRows.map((row, idx) =>
      sampleOffice({
        source_key: `ut-school-${String(idx)}`,
        slug: `ut-school-${String(idx)}`,
        jurisdiction_key: row.unitKey,
        district_key: `tiger:unsd:4900${String(idx).padStart(3, '0')}`,
        office_type_id: 'school-board',
        title: `Utah School District ${String(idx)} Board of Education`,
        placeholder: true,
        seats: 1,
        body_size: null,
        term_years: null,
        partisan: false,
      }),
    );
    const refs = utSchoolRows.map((row, idx) =>
      sampleRef({
        slug: `ut-school-${String(idx)}`,
        identity: `${row.unitKey}|local-board-of-education|tiger:unsd:4900${String(idx).padStart(3, '0')}`,
        template_key: 'local-board-of-education',
        office_type_id: 'school-board',
        jurisdiction_key: row.unitKey,
        jurisdiction_kind: 'school_district',
        district_key: `tiger:unsd:4900${String(idx).padStart(3, '0')}`,
        seats: 1,
        body_size: null,
        term_years: null,
      }),
    );

    const out = applyVerifiedBoardSizes({
      data: utData,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices,
      officeRefs: refs,
      officePowers: [],
      template: templateOut,
    });

    expect(out.sized).toBe(37);
    expect(out.offices.reduce((sum, o) => sum + o.seats, 0)).toBe(207);
    for (const office of out.offices) {
      expect(office.placeholder, office.slug).toBe(false);
      expect(office.term_years, office.slug).toBe(4);
      expect(office.field_meta.term_years, office.slug).toMatchObject({
        rule_citation: 'Utah Code 20A-14-203(2)(a)',
        confidence: 'medium',
        checked_at: '2026-12-20T00:00:00.000Z',
      });
    }
    for (const ref of out.officeRefs) {
      expect(ref.term_years, ref.slug).toBe(4);
    }

    // Explicit term_years on a size row overrides the template's cited term_years.
    const overrideData = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          {
            url: 'https://example.gov/ut-district-charter',
            quote: 'Five board members elected for two-year terms.',
          },
        ],
        sizes: [
          {
            state: 'UT',
            unit_key: 'census:114387',
            office_type_id: 'school-board',
            seats: 5,
            basis: 'charter_or_official_record',
            source: 0,
            term_years: 2,
          },
        ],
        removals: [],
      },
      'UT',
    );
    const overridden = applyVerifiedBoardSizes({
      data: overrideData,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'ut-override-school',
          slug: 'ut-override-school',
          jurisdiction_key: 'census:114387',
          office_type_id: 'school-board',
          placeholder: true,
          term_years: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ut-override-school',
          template_key: 'local-board-of-education',
          jurisdiction_key: 'census:114387',
          office_type_id: 'school-board',
          term_years: null,
        }),
      ],
      officePowers: [],
      template: templateOut,
    });
    expect(overridden.offices[0]?.term_years).toBe(2);
    expect(overridden.offices[0]?.field_meta.term_years).toEqual({
      source_url: 'https://example.gov/ut-district-charter',
      quote: 'Five board members elected for two-year terms.',
      confidence: 'medium',
      checked_at: '2026-12-26T00:00:00.000Z',
    });
    expect(overridden.officeRefs[0]?.term_years).toBe(2);

    // Step-3 placeholder with no template_key stays term_years: null when the size row omits it.
    const unlinked = applyVerifiedBoardSizes({
      data: utData,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'ut-unlinked-school',
          slug: 'ut-unlinked-school',
          jurisdiction_key: 'census:114387',
          office_type_id: 'school-board',
          placeholder: true,
          term_years: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ut-unlinked-school',
          template_key: null,
          jurisdiction_key: 'census:114387',
          office_type_id: 'school-board',
          term_years: null,
        }),
      ],
      officePowers: [],
      template: templateOut,
    });
    expect(unlinked.sized).toBe(1);
    expect(unlinked.offices[0]?.term_years).toBeNull();
    expect(unlinked.offices[0]?.field_meta.term_years).toBeUndefined();
    expect(unlinked.officeRefs[0]?.term_years).toBeNull();
  });
});
