import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import { mergeRosterHolders } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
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
    // Missoula County Montana school board sizes from data/board-size-rules/mt-missoula-schools.yaml.
    for (const [unitKey, expectedSeats] of [
      ['census:108299', 5],
      ['census:180615', 5],
      ['census:248772', 11],
    ] as const) {
      const entry = file.sizes.find(
        (r) => r.state === 'MT' && r.unit_key === unitKey && r.office_type_id === 'school-board',
      );
      expect(entry?.seats, unitKey).toBe(expectedSeats);
    }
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

  it('replaces an already-sized whole-body template office when replaces_default is true and never touches ward seats', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          {
            url: 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results/2024/school-district.pdf',
            quote: 'trustee areas 1-7 on ballot',
          },
        ],
        sizes: [
          {
            state: 'CA',
            unit_key: 'census:178377',
            office_type_id: 'school-board',
            seats: 5,
            basis: 'official_source',
            source: 0,
            replaces_default: true,
          },
          {
            state: 'CA',
            unit_key: 'census:178231',
            office_type_id: 'school-board',
            seats: 7,
            basis: 'official_source',
            source: 0,
            replaces_default: true,
          },
          {
            state: 'CA',
            unit_key: 'census:101250',
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            replaces_default: true,
          },
        ],
        removals: [],
      },
      'CA',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-27T00:00:00.000Z',
      today: '2026-12-27',
      offices: [
        // Sized 3-seat board replaced to 5 seats.
        sampleOffice({
          source_key: 'ca-stockton-board',
          slug: 'ca-stockton-board',
          jurisdiction_key: 'census:178377',
          district_key: 'tiger:unsd:0638010',
          office_type_id: 'school-board',
          placeholder: false,
          seats: 3,
          body_size: 3,
        }),
        // Sized 5-seat board replaced to 7 seats.
        sampleOffice({
          source_key: 'ca-downey-board',
          slug: 'ca-downey-board',
          jurisdiction_key: 'census:178231',
          district_key: 'tiger:unsd:0611460',
          office_type_id: 'school-board',
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
        // Ward-based council seats must never be altered by replaces_default.
        sampleOffice({
          source_key: 'ca-ward-1',
          slug: 'ca-ward-1',
          jurisdiction_key: 'census:101250',
          district_key: 'ward:0644000:district-1',
          office_type_id: 'city-council',
          placeholder: false,
          seats: 1,
          body_size: 15,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ca-stockton-board',
          jurisdiction_key: 'census:178377',
          district_key: 'tiger:unsd:0638010',
          office_type_id: 'school-board',
          seats: 3,
          body_size: 3,
          template_seats: 3,
        }),
        sampleRef({
          slug: 'ca-downey-board',
          jurisdiction_key: 'census:178231',
          district_key: 'tiger:unsd:0611460',
          office_type_id: 'school-board',
          seats: 5,
          body_size: 5,
          template_seats: 5,
        }),
        sampleRef({
          slug: 'ca-ward-1',
          jurisdiction_key: 'census:101250',
          district_key: 'ward:0644000:district-1',
          office_type_id: 'city-council',
          seats: 1,
          body_size: 15,
          template_seats: 1,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(2);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual([
      ['ca-stockton-board', 5, 5],
      ['ca-downey-board', 7, 7],
      ['ca-ward-1', 1, 15],
    ]);
    expect(out.officeRefs.map((r) => [r.slug, r.seats, r.body_size, r.template_seats])).toEqual([
      ['ca-stockton-board', 5, 5, 5],
      ['ca-downey-board', 7, 7, 7],
      ['ca-ward-1', 1, 15, 1],
    ]);
  });

  it('enforces effective_from so elected offices such as Falmouth, Avon, and Arlington stay active until their last day', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://malegislature.gov/Laws/SessionLaws/Acts/2024' }],
        sizes: [
          {
            state: 'MA',
            unit_key: 'census:106081',
            office_type_id: 'township-board',
            seats: 5,
            basis: 'charter_or_official_record',
            source: 0,
            replaces_default: true,
            effective_from: '2027-05-18',
          },
        ],
        removals: [
          {
            state: 'MA',
            unit_key: 'census:106081',
            office_type_id: 'township-officer',
            reason: 'appointed_not_elected',
            source_url: 'https://malegislature.gov/Laws/SessionLaws/Acts/2024',
            effective_from: '2026-06-22',
          },
          {
            state: 'MA',
            unit_key: 'census:106010',
            office_type_id: 'township-officer',
            reason: 'appointed_not_elected',
            source_url: 'https://malegislature.gov/Laws/SessionLaws/Acts/2024',
            effective_from: '2027-04-15',
          },
          {
            state: 'MA',
            unit_key: 'census:106008',
            office_type_id: 'township-officer',
            reason: 'appointed_not_elected',
            source_url: 'https://malegislature.gov/Laws/SessionLaws/Acts/2024',
            effective_from: '2027-04-06',
          },
        ],
      },
      'MA',
    );

    const offices = [
      sampleOffice({
        source_key: 'ma-falmouth-select-board',
        slug: 'ma-falmouth-select-board',
        jurisdiction_key: 'census:106081',
        office_type_id: 'township-board',
        placeholder: false,
        seats: 3,
        body_size: 3,
      }),
      sampleOffice({
        source_key: 'ma-falmouth-town-clerk',
        slug: 'ma-falmouth-town-clerk',
        jurisdiction_key: 'census:106081',
        office_type_id: 'township-officer',
        placeholder: true,
      }),
      sampleOffice({
        source_key: 'ma-avon-town-clerk',
        slug: 'ma-avon-town-clerk',
        jurisdiction_key: 'census:106010',
        office_type_id: 'township-officer',
        placeholder: true,
      }),
      sampleOffice({
        source_key: 'ma-arlington-town-clerk',
        slug: 'ma-arlington-town-clerk',
        jurisdiction_key: 'census:106008',
        office_type_id: 'township-officer',
        placeholder: true,
      }),
    ];
    const officeRefs = offices.map((o) =>
      sampleRef({
        slug: o.slug,
        jurisdiction_key: o.jurisdiction_key,
        office_type_id: o.office_type_id,
        seats: o.seats,
        body_size: o.body_size,
      }),
    );

    // Before Falmouth's effective_from (2026-06-22), all three clerks and the 3-seat board stay intact.
    const beforeAll = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-06-21T00:00:00.000Z',
      today: '2026-06-21',
      offices,
      officeRefs,
      officePowers: [],
    });
    expect(beforeAll.removed).toBe(0);
    expect(beforeAll.sized).toBe(0);
    expect(beforeAll.offices.map((o) => o.slug)).toEqual([
      'ma-falmouth-select-board',
      'ma-falmouth-town-clerk',
      'ma-avon-town-clerk',
      'ma-arlington-town-clerk',
    ]);

    // On 2026-12-27, Falmouth's clerk transition has taken effect, while Avon, Arlington, and the
    // 2027 board size change have not started early.
    const mid = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-27T00:00:00.000Z',
      today: '2026-12-27',
      offices,
      officeRefs,
      officePowers: [],
    });
    expect(mid.removed).toBe(1);
    expect(mid.sized).toBe(0);
    expect(mid.offices.map((o) => [o.slug, o.seats])).toEqual([
      ['ma-falmouth-select-board', 3],
      ['ma-avon-town-clerk', 1],
      ['ma-arlington-town-clerk', 1],
    ]);

    // On 2027-05-18, all effective transitions apply.
    const afterAll = applyVerifiedBoardSizes({
      data,
      checkedAt: '2027-05-18T00:00:00.000Z',
      today: '2027-05-18',
      offices,
      officeRefs,
      officePowers: [],
    });
    expect(afterAll.removed).toBe(3);
    expect(afterAll.sized).toBe(1);
    expect(afterAll.offices.map((o) => [o.slug, o.seats])).toEqual([
      ['ma-falmouth-select-board', 5],
    ]);
  });

  it('updates an existing base size row in place when a supplementary rule explicitly replaces_default', () => {
    const merged = mergeVerifiedBoardSizesFiles(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/default-statute' }],
        sizes: [
          {
            state: 'CA',
            unit_key: 'census:210109',
            office_type_id: 'school-board',
            seats: 5,
            basis: 'statute_strong_default',
            source: 0,
          },
        ],
        removals: [],
      },
      [
        {
          schema_version: 1,
          sources: [{ url: 'https://example.gov/ballot-proof' }],
          sizes: [
            {
              state: 'CA',
              unit_key: 'census:210109',
              office_type_id: 'school-board',
              seats: 7,
              basis: 'official_source',
              source: 0,
              replaces_default: true,
            },
          ],
          removals: [],
        },
      ],
    );
    expect(merged.sizes).toHaveLength(1);
    expect(merged.sizes[0]).toMatchObject({
      state: 'CA',
      unit_key: 'census:210109',
      seats: 7,
      source: 1,
      replaces_default: true,
    });
  });

  it('holds verified IA (97), MN (181), and CA (45) seven-seat school boards while excluding anomalous and special-election cases', async () => {
    const file = await loadVerifiedBoardSizes();

    // Iowa: 97 verified 7-seat school boards with replaces_default; 20 anomalous boards (6, 8, 9, 10) stay held.
    const iaSchools = file.sizes.filter(
      (r) => r.state === 'IA' && r.office_type_id === 'school-board',
    );
    expect(iaSchools).toHaveLength(97);
    expect(iaSchools.every((r) => r.seats === 7 && r.replaces_default === true)).toBe(true);
    const iaUnitKeys = new Set(iaSchools.map((r) => r.unit_key));
    const heldAnomalousIa = [
      'census:185438', // Albia (10)
      'census:179387', // Clarke (8)
      'census:201790', // Clear Creek Amana (8)
      'census:203163', // Colfax-Mingo (10)
      'census:210312', // Dike-New Hartford (6)
      'census:179454', // East Marshall (6)
      'census:116582', // Forest City (10)
      'census:126840', // Grinnell-Newburg (6)
      'census:104602', // Hampton-Dumont (9)
      'census:185441', // Lawton-Bronson (6)
      'census:179403', // Maquoketa Valley (6)
      'census:179424', // Mt. Pleasant (10)
      'census:179410', // North Fayette Valley (8)
      'census:179501', // North Iowa (8)
      'census:104607', // PCM (8)
      'census:203160', // Panorama (8)
      'census:201786', // South Hamilton (6)
      'census:211533', // Southeast Warren (9)
      'census:116568', // Underwood (6)
      'census:203156', // West Central (6)
    ];
    for (const unitKey of heldAnomalousIa) {
      expect(iaUnitKeys.has(unitKey), `IA anomalous board must stay held: ${unitKey}`).toBe(false);
    }

    // Minnesota: 181 verified 7-seat school boards with replaces_default; 12 special-election 6-seat
    // boards stay at default 6, and anomalous 8-seat / Minneapolis split boards stay untouched.
    const mnSchools = file.sizes.filter(
      (r) => r.state === 'MN' && r.office_type_id === 'school-board',
    );
    expect(mnSchools).toHaveLength(181);
    expect(mnSchools.every((r) => r.seats === 7 && r.replaces_default === true)).toBe(true);
    const mnUnitKeys = new Set(mnSchools.map((r) => r.unit_key));
    expect(mnUnitKeys.has('census:202038')).toBe(true); // Aitkin ISD #1
    expect(mnUnitKeys.has('census:188327')).toBe(false); // Minneapolis SSD #1 (3+6 in template)
    expect(mnUnitKeys.has('census:210474')).toBe(false); // International Falls (anomalous 8)
    expect(mnUnitKeys.has('census:180175')).toBe(false); // Thief River Falls (anomalous 8)
    const mnSpecialSix = [
      'census:210467', // Detroit Lakes ISD #22
      'census:203304', // Cannon Falls ISD #252
      'census:180109', // Deer River ISD #317
      'census:212816', // Littlefork-Big Falls ISD #362
      'census:107318', // Lake of the Woods ISD #390
      'census:107327', // Lester Prairie ISD #424
      'census:180152', // Upsala ISD #487
      'census:117059', // Southland ISD #500
      'census:188335', // Floodwood ISD #698
      'census:180216', // Hibbing ISD #701
      'census:188336', // Becker ISD #726
      'census:210469', // Ortonville ISD #2903
    ];
    for (const unitKey of mnSpecialSix) {
      expect(
        mnUnitKeys.has(unitKey),
        `MN special-election 6-seat board must stay at 6: ${unitKey}`,
      ).toBe(false);
    }

    // California: 45 verified 7-seat school boards with replaces_default; named acceptance districts
    // and in-place updates (Exeter, Woodlake) stand at 7, while unproven/5-seat boards stay excluded.
    const caSeven = file.sizes.filter(
      (r) => r.state === 'CA' && r.office_type_id === 'school-board' && r.seats === 7,
    );
    expect(caSeven).toHaveLength(45);
    expect(caSeven.every((r) => r.replaces_default === true)).toBe(true);
    const caSevenKeys = new Set(caSeven.map((r) => r.unit_key));
    for (const unitKey of [
      'census:178377', // Stockton Unified
      'census:213255', // Manteca Unified
      'census:213282', // Lodi Unified
      'census:210081', // Tracy Joint Unified
      'census:178231', // Downey Unified
      'census:178243', // Norwalk-La Mirada Unified
      'census:178261', // ABC Unified
      'census:210109', // Exeter Unified (updated in place from 5 -> 7)
      'census:116006', // Woodlake Unified (updated in place from 5 -> 7)
      'census:101304', // San Francisco Unified
    ]) {
      expect(caSevenKeys.has(unitKey), `CA verified 7-seat board missing: ${unitKey}`).toBe(true);
    }
    for (const unitKey of [
      'census:210091', // Shasta Union High (5 members)
      'census:178130', // Dublin Unified (5 members + 2 student reps)
      'census:194736', // Atascadero Unified (held: 7 full terms only)
      'census:178354', // San Bernardino City Unified (held: 7 full terms only)
      'census:115863', // Santa Monica-Malibu Unified (held: 7 full terms only)
      'census:210051', // Delhi Unified (held: 7 full terms only)
      'census:115812', // Mendota Unified (held: 7 full terms only)
    ]) {
      expect(caSevenKeys.has(unitKey), `CA excluded/held board must not be 7: ${unitKey}`).toBe(
        false,
      );
    }
  });

  it('includes checked official sizes for the largest cities and Long Island towns while leaving unread Brookhaven at default', async () => {
    const file = await loadVerifiedBoardSizes();
    const expected: readonly [string, string, number][] = [
      ['OH', 'census:209050', 9], // Columbus city
      ['KY', 'census:165866', 26], // Louisville/Jefferson County metro government
      ['NY', 'census:170895', 6], // Hempstead town
      ['NY', 'census:170896', 6], // Oyster Bay town
      ['NY', 'census:131387', 6], // North Hempstead town
      ['MO', 'census:186236', 12], // Kansas City city (12 council + 1 mayor = 13)
      ['CA', 'census:161229', 6], // Irvine city
      ['AR', 'census:100435', 10], // Little Rock city
      ['IL', 'census:189929', 12], // Aurora city
      ['FL', 'census:161586', 7], // Hollywood city
      ['IL', 'census:162299', 8], // Naperville city
      ['FL', 'census:161572', 7], // Gainesville city
      ['FL', 'census:161595', 5], // Coral Springs city
      ['ID', 'census:162037', 6], // Meridian city
    ];
    for (const [state, unitKey, seats] of expected) {
      const stateData = verifiedBoardSizesForState(file, state);
      const entry = stateData.sizes.get(`${unitKey}|city-council`);
      expect(entry, `${state} ${unitKey}`).toBeDefined();
      expect(entry?.seats, `${state} ${unitKey}`).toBe(seats);
      expect(entry?.basis, `${state} ${unitKey}`).toBe('official_source');
    }
    // Brookhaven town council stays at the NY Town Law default until an official page is read.
    const nyData = verifiedBoardSizesForState(file, 'NY');
    const brookhaven = nyData.sizes.get('census:171023|city-council');
    expect(brookhaven?.seats).toBe(4);
    expect(brookhaven?.basis).toBe('statute_strong_default');
  });

  it('graduates Aurora, Naperville, Kansas City, Irvine, Little Rock, Meridian, and Florida commissions to checked sizes', async () => {
    const file = await loadVerifiedBoardSizes();
    const cases: readonly [string, string, number, boolean][] = [
      ['IL', 'census:189929', 12, true],
      ['IL', 'census:162299', 8, true],
      ['MO', 'census:186236', 12, true],
      ['CA', 'census:161229', 6, false],
      ['AR', 'census:100435', 10, true],
      ['FL', 'census:161586', 7, false],
      ['FL', 'census:161572', 7, false],
      ['FL', 'census:161595', 5, false],
      ['ID', 'census:162037', 6, true],
    ];
    for (const [state, unitKey, expectedSeats, hasMayor] of cases) {
      const slug = `${state.toLowerCase()}-${unitKey.slice(7)}-council`;
      const offices: BOffice[] = [
        sampleOffice({
          source_key: slug,
          slug,
          jurisdiction_key: unitKey,
          office_type_id: 'city-council',
          placeholder: true,
        }),
      ];
      const refs: OfficeRefRow[] = [
        sampleRef({
          slug,
          jurisdiction_key: unitKey,
          office_type_id: 'city-council',
        }),
      ];
      if (hasMayor) {
        const mayorSlug = `${state.toLowerCase()}-${unitKey.slice(7)}-mayor`;
        offices.push(
          sampleOffice({
            source_key: mayorSlug,
            slug: mayorSlug,
            jurisdiction_key: unitKey,
            office_type_id: 'mayor',
            placeholder: false,
            seats: 1,
            body_size: 1,
          }),
        );
        refs.push(
          sampleRef({
            slug: mayorSlug,
            jurisdiction_key: unitKey,
            office_type_id: 'mayor',
            seats: 1,
            body_size: 1,
          }),
        );
      }
      const out = applyVerifiedBoardSizes({
        data: verifiedBoardSizesForState(file, state),
        checkedAt: '2026-12-26T00:00:00.000Z',
        offices,
        officeRefs: refs,
        officePowers: [],
      });
      const council = out.offices.find((o) => o.slug === slug);
      expect(council?.placeholder, `${state} ${unitKey}`).toBe(false);
      expect(council?.seats, `${state} ${unitKey}`).toBe(expectedSeats);
      expect(council?.body_size, `${state} ${unitKey}`).toBe(expectedSeats);
    }
  });

  it('graduates Hempstead, Oyster Bay, and North Hempstead councils to 6 seats so the Nassau list seats all 18 council members', async () => {
    const file = await loadVerifiedBoardSizes();
    const nyData = verifiedBoardSizesForState(file, 'NY');
    const towns = [
      { key: 'census:170895', slug: 'ny-hempstead-town-council', name: 'Hempstead' },
      { key: 'census:170896', slug: 'ny-oyster-bay-town-council', name: 'Oyster Bay' },
      { key: 'census:131387', slug: 'ny-north-hempstead-town-council', name: 'North Hempstead' },
    ] as const;

    const offices = towns.map((t) =>
      sampleOffice({
        source_key: t.slug,
        slug: t.slug,
        jurisdiction_key: t.key,
        office_type_id: 'city-council',
        placeholder: false,
        seats: 1,
        seat_count_known: false,
      }),
    );
    const refs = towns.map((t) =>
      sampleRef({
        slug: t.slug,
        jurisdiction_key: t.key,
        office_type_id: 'city-council',
        seats: 1,
        seat_count_known: false,
      }),
    );

    const graduated = applyVerifiedBoardSizes({
      data: nyData,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices,
      officeRefs: refs,
      officePowers: [],
    });
    expect(graduated.sized).toBe(3);
    expect(graduated.offices.map((o) => [o.slug, o.seats])).toEqual(towns.map((t) => [t.slug, 6]));

    const nassauProof = {
      source_url:
        'https://www.nassaucountyny.gov/DocumentCenter/View/51151/2026-Elected-Officials-List',
      quote: '2026 Elected Officials List',
      confidence: 'high' as const,
      checked_at: '2026-12-26T00:00:00.000Z',
    };
    const holdings: RosterHolding[] = towns.flatMap((t, townIdx) =>
      Array.from({ length: 6 }, (_, i): RosterHolding => {
        const last = `Member${String(townIdx * 6 + i + 1)}`;
        return {
          kind: 'directory',
          directory: 'nassau_2026_elected_officials',
          officeKey: t.slug,
          name: `${t.name} ${last}`,
          first: t.name,
          middle: null,
          last,
          suffix: null,
          seatLabel: `District ${String(i + 1)}`,
          since: null,
          termEnd: null,
          proof: nassauProof,
          sinceProof: null,
          termEndProof: null,
          website: null,
        };
      }),
    );

    // At the old statutory default of 4 seats per town, all 18 council members are rejected.
    const rejectedAtFour = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings,
      seats: new Map(towns.map((t) => [t.slug, 4])),
    });
    expect(rejectedAtFour.officeholders).toHaveLength(0);
    expect(rejectedAtFour.counts.roster_over_seats).toBe(18);

    // With the graduated 6-seat boards, all 18 council members are seated cleanly.
    const seatedAtSix = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings,
      seats: new Map(graduated.offices.map((o) => [o.slug, o.seats])),
    });
    expect(seatedAtSix.officeholders).toHaveLength(18);
    expect(seatedAtSix.counts.roster_over_seats).toBe(0);
  });

  it('holds verified January board sizes for WY, OR, UT, and MI and keeps Green River mayor', async () => {
    const file = await loadVerifiedBoardSizes();
    const sizeOf = (state: string, unitKey: string, officeTypeId: string) =>
      file.sizes.find(
        (r) => r.state === state && r.unit_key === unitKey && r.office_type_id === officeTypeId,
      )?.seats;

    // Green River, WY keeps its elected mayor and six-seat council.
    expect(sizeOf('WY', 'census:205729', 'city-council')).toBe(6);
    expect(
      file.removals.some(
        (r) => r.state === 'WY' && r.unit_key === 'census:205729' && r.office_type_id === 'mayor',
      ),
    ).toBe(false);

    // Grand Traverse County, MI board of commissioners has nine seats.
    expect(sizeOf('MI', 'census:184180', 'county-commission')).toBe(9);

    // Six corrected Oregon city councils.
    for (const [unitKey, expected] of [
      ['census:173712', 6], // Newberg
      ['census:173633', 4], // Wilsonville
      ['census:111601', 6], // Ashland
      ['census:193960', 6], // Bend
      ['census:133233', 6], // Stanfield
      ['census:133210', 6], // Port Orford
    ] as const) {
      expect(sizeOf('OR', unitKey, 'city-council'), unitKey).toBe(expected);
    }

    // Four corrected and eighteen added Utah city councils plus four large school boards.
    for (const [unitKey, expected] of [
      ['census:114311', 7], // West Jordan
      ['census:176519', 5], // Vineyard
      ['census:251613', 5], // Lake Point
      ['census:251252', 5], // Erda
      ['census:176452', 5], // Tremonton
      ['census:114288', 5], // Smithfield
      ['census:205531', 5], // Logan
      ['census:135820', 5], // Panguitch
      ['census:176479', 4], // Tropic
      ['census:176493', 7], // Sandy
      ['census:135828', 5], // Murray
      ['census:176494', 5], // Taylorsville
      ['census:215764', 4], // Cottonwood Heights
      ['census:176495', 6], // West Valley City
      ['census:135829', 7], // South Salt Lake
      ['census:176492', 7], // Salt Lake City
      ['census:194158', 5], // Mount Pleasant
      ['census:176517', 7], // Provo
      ['census:176528', 7], // Ogden
      ['census:114329', 4], // Huntsville
      ['census:213292', 5], // Hooper
      ['census:176513', 4], // Genola
    ] as const) {
      expect(sizeOf('UT', unitKey, 'city-council'), unitKey).toBe(expected);
    }
    for (const unitKey of [
      'census:183191', // Davis
      'census:187827', // Granite
      'census:211615', // Jordan
      'census:203817', // Alpine
    ]) {
      expect(sizeOf('UT', unitKey, 'school-board'), unitKey).toBe(7);
    }
  });
});
