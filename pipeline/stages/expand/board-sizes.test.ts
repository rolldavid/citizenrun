import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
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
    // Tooele County, Utah operates a five-member county council (Districts 1-5), not three.
    expect(
      file.sizes.find(
        (r) =>
          r.state === 'UT' &&
          r.unit_key === 'census:176441' &&
          r.office_type_id === 'county-commission',
      )?.seats,
    ).toBe(5);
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
    // Charles City County expanded its Board of Supervisors to 4 seats (At Large + 3 districts).
    const charlesCity = file.sizes.find(
      (r) =>
        r.state === 'VA' &&
        r.unit_key === 'census:191744' &&
        r.office_type_id === 'county-commission',
    );
    expect(charlesCity?.seats).toBe(4);
    expect(charlesCity?.grade).toBe('A');
    expect(file.sources[charlesCity?.source ?? -1]?.url).toBe(
      'https://www.elections.virginia.gov/media/boardpapers/calendar/2027_2031CountyBOS.pdf',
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

  it('loads 68 Texas Special District Local Laws Code board sizes and graduates placeholder offices cleanly', async () => {
    const file = await loadVerifiedBoardSizes();
    const txSpecial = file.sizes.filter(
      (row) => row.state === 'TX' && row.office_type_id === 'special-district-other',
    );
    expect(txSpecial).toHaveLength(68);
    for (const row of txSpecial) {
      expect(row.basis).toBe('statute_fixed');
      expect(row.grade).toBe('A');
      expect(row.seats).toBeGreaterThanOrEqual(5);
      expect(row.seats).toBeLessThanOrEqual(9);
      const src = file.sources[row.source];
      expect(src).toBeDefined();
      expect(src?.url).toMatch(
        /^https:\/\/tcss\.legis\.texas\.gov\/resources\/SD\/htm\/SD\.\d+\.htm$/u,
      );
      expect(src?.quote).toBeTruthy();
    }

    // Held overfull/mixed/appointed districts must not be loaded as statutory elected sizes.
    const txUnits = new Set(txSpecial.map((row) => row.unit_key));
    for (const heldUnit of [
      'census:195172', // Frio Hospital District (9 filed names on 7 seats)
      'census:140337', // Mesquite Groundwater Conservation District (8 filed names on 5 seats)
      'census:158009', // Knox County Hospital District (mixed appointed/elected)
      'census:205520', // Port Mansfield Public Utility District (appointed)
    ]) {
      expect(txUnits.has(heldUnit), heldUnit).toBe(false);
    }

    const txData = verifiedBoardSizesForState(file, 'TX');
    const out = applyVerifiedBoardSizes({
      data: txData,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'tx-angleton-danbury-hospital-district',
          slug: 'tx-angleton-danbury-hospital-district',
          jurisdiction_key: 'census:157191',
          district_key: 'census:157191',
          office_type_id: 'special-district-other',
          title: 'Angleton-Danbury Hospital District Board',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'tx-ballinger-memorial-hospital-district',
          slug: 'tx-ballinger-memorial-hospital-district',
          jurisdiction_key: 'census:140514',
          district_key: 'census:140514',
          office_type_id: 'special-district-other',
          title: 'Ballinger Memorial Hospital District Board',
          placeholder: true,
        }),
        sampleOffice({
          source_key: 'tx-driftwood-conservation-district',
          slug: 'tx-driftwood-conservation-district',
          jurisdiction_key: 'census:249239',
          district_key: 'census:249239',
          office_type_id: 'special-district-other',
          title: 'Driftwood Conservation District Board',
          placeholder: true,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'tx-angleton-danbury-hospital-district',
          jurisdiction_key: 'census:157191',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-other',
        }),
        sampleRef({
          slug: 'tx-ballinger-memorial-hospital-district',
          jurisdiction_key: 'census:140514',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-other',
        }),
        sampleRef({
          slug: 'tx-driftwood-conservation-district',
          jurisdiction_key: 'census:249239',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-other',
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(3);
    expect(out.offices.map((o) => [o.slug, o.placeholder, o.seats, o.body_size])).toEqual([
      ['tx-angleton-danbury-hospital-district', false, 9, 9],
      ['tx-ballinger-memorial-hospital-district', false, 7, 7],
      ['tx-driftwood-conservation-district', false, 5, 5],
    ]);
    const angleton = out.offices.find((o) => o.slug === 'tx-angleton-danbury-hospital-district');
    expect(angleton?.field_meta['seats']?.source_url).toBe(
      'https://tcss.legis.texas.gov/resources/SD/htm/SD.1002.htm',
    );
    expect(angleton?.field_meta['seats']?.quote).toContain('nine persons elected');
  });

  it('loads WA districts and five-seat ports from wa-districts-ports.yaml, upgrades defaults upward, and removes non-directly-elected fire authorities', async () => {
    const file = await loadVerifiedBoardSizes();
    const wa = verifiedBoardSizesForState(file, 'WA');

    // All six five-seat ports (including Port of Seattle) have 5 seats.
    for (const unitKey of [
      'census:158973', // Port of Seattle
      'census:159140', // Port of Tacoma
      'census:159164', // Port of Orcas
      'census:136287', // Port of Anacortes
      'census:207362', // Port of Edmonds
      'census:114811', // Port of Olympia
    ]) {
      expect(wa.sizes.get(`${unitKey}|special-district-other`)?.seats, unitKey).toBe(5);
    }

    // Held conflicting fire districts and ended districts are never loaded.
    for (const heldKey of [
      'census:158899', // Grays Harbor FPD 6 (text says 3 vs number 5)
      'census:136201', // Jefferson FPD 1 (text says 6 vs number 5)
      'census:158960', // King FPD 40 (cut from 5 to 3)
      'census:159050', // Cowlitz-Lewis FPD 20 (text says 3 vs number 6)
      'census:205616', // Mason FPD 18 (text says 3 vs ballot Position 4)
      'census:136279', // Pierce FPD 18 (merged 2026-01-01)
      'census:202785', // Pierce FPD 21 (merged 2026-01-01)
    ]) {
      expect(wa.sizes.has(`${heldKey}|fire-district-board`), heldKey).toBe(false);
    }

    // replaces_default upgrades a 3-seat default upward to 5, and remove_sized removes appointed fire authorities.
    const out = applyVerifiedBoardSizes({
      data: wa,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'wa-central-pierce-fire-and-rescue-commissioner',
          slug: 'wa-central-pierce-fire-and-rescue-commissioner',
          jurisdiction_key: 'census:140727',
          office_type_id: 'fire-district-board',
          placeholder: false,
          seats: 3,
          body_size: 3,
        }),
        sampleOffice({
          source_key: 'wa-eastside-fire-and-rescue-commissioner',
          slug: 'wa-eastside-fire-and-rescue-commissioner',
          jurisdiction_key: 'census:158953',
          office_type_id: 'fire-district-board',
          placeholder: false,
          seats: 3,
          body_size: 3,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'wa-central-pierce-fire-and-rescue-commissioner',
          jurisdiction_key: 'census:140727',
          office_type_id: 'fire-district-board',
          seats: 3,
          body_size: 3,
        }),
        sampleRef({
          slug: 'wa-eastside-fire-and-rescue-commissioner',
          jurisdiction_key: 'census:158953',
          office_type_id: 'fire-district-board',
          seats: 3,
          body_size: 3,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(1);
    expect(out.removed).toBe(1);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual([
      ['wa-central-pierce-fire-and-rescue-commissioner', 5, 5],
    ]);
    expect(out.removedSlugs.has('wa-eastside-fire-and-rescue-commissioner')).toBe(true);
  });

  it('loads Minnesota five-seat township board overrides and targeted appointed officer removals', async () => {
    const file = await loadVerifiedBoardSizes();
    const mn = verifiedBoardSizesForState(file, 'MN');

    // Castle Rock and Eureka each have 5-seat township boards overriding the 3-seat statutory default.
    for (const unitKey of ['census:106996', 'census:167892']) {
      const entry = mn.sizes.get(`${unitKey}|township-board`);
      expect(entry?.seats, unitKey).toBe(5);
      expect(entry?.replacesDefault, unitKey).toBe(true);
    }

    // All 8 verified appointed MN township clerk/treasurer offices are registered with template_key.
    const expectedRemovals: readonly (readonly [string, string])[] = [
      ['census:129053', 'town-clerk'], // Bridgewater Clerk
      ['census:129054', 'town-clerk'], // Forest Clerk
      ['census:168349', 'town-clerk'], // Northfield Clerk
      ['census:129056', 'town-clerk'], // Webster Clerk
      ['census:129054', 'town-treasurer'], // Forest Treasurer
      ['census:168550', 'town-treasurer'], // Monticello Treasurer
      ['census:128849', 'town-clerk'], // Franconia Clerk
      ['census:202010', 'town-clerk'], // Amador Clerk
    ];
    for (const [unitKey, templateKey] of expectedRemovals) {
      const removal = mn.removals.get(`${unitKey}|township-officer|${templateKey}`);
      expect(removal?.reason, `${unitKey}|${templateKey}`).toBe('appointed_not_elected');
    }

    // Apply onto expanded MN township offices: Castle Rock & Eureka upgrade 3 -> 5 seats;
    // Bridgewater Clerk is removed while Bridgewater's elected Treasurer stays; Forest Clerk &
    // Treasurer are both removed while Forest's 3-seat Board of Supervisors stays.
    const out = applyVerifiedBoardSizes({
      data: mn,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'mn-castle-rock-board',
          slug: 'mn-castle-rock-board',
          jurisdiction_key: 'census:106996',
          office_type_id: 'township-board',
          placeholder: false,
          seats: 3,
          body_size: 3,
        }),
        sampleOffice({
          source_key: 'mn-eureka-board',
          slug: 'mn-eureka-board',
          jurisdiction_key: 'census:167892',
          office_type_id: 'township-board',
          placeholder: false,
          seats: 3,
          body_size: 3,
        }),
        sampleOffice({
          source_key: 'mn-bridgewater-clerk',
          slug: 'mn-bridgewater-clerk',
          jurisdiction_key: 'census:129053',
          office_type_id: 'township-officer',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'mn-bridgewater-treasurer',
          slug: 'mn-bridgewater-treasurer',
          jurisdiction_key: 'census:129053',
          office_type_id: 'township-officer',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'mn-forest-board',
          slug: 'mn-forest-board',
          jurisdiction_key: 'census:129054',
          office_type_id: 'township-board',
          placeholder: false,
          seats: 3,
          body_size: 3,
        }),
        sampleOffice({
          source_key: 'mn-forest-clerk',
          slug: 'mn-forest-clerk',
          jurisdiction_key: 'census:129054',
          office_type_id: 'township-officer',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'mn-forest-treasurer',
          slug: 'mn-forest-treasurer',
          jurisdiction_key: 'census:129054',
          office_type_id: 'township-officer',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'mn-castle-rock-board',
          template_key: 'town-supervisors',
          jurisdiction_key: 'census:106996',
          office_type_id: 'township-board',
          seats: 3,
          body_size: 3,
        }),
        sampleRef({
          slug: 'mn-eureka-board',
          template_key: 'town-supervisors',
          jurisdiction_key: 'census:167892',
          office_type_id: 'township-board',
          seats: 3,
          body_size: 3,
        }),
        sampleRef({
          slug: 'mn-bridgewater-clerk',
          template_key: 'town-clerk',
          jurisdiction_key: 'census:129053',
          office_type_id: 'township-officer',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'mn-bridgewater-treasurer',
          template_key: 'town-treasurer',
          jurisdiction_key: 'census:129053',
          office_type_id: 'township-officer',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'mn-forest-board',
          template_key: 'town-supervisors',
          jurisdiction_key: 'census:129054',
          office_type_id: 'township-board',
          seats: 3,
          body_size: 3,
        }),
        sampleRef({
          slug: 'mn-forest-clerk',
          template_key: 'town-clerk',
          jurisdiction_key: 'census:129054',
          office_type_id: 'township-officer',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'mn-forest-treasurer',
          template_key: 'town-treasurer',
          jurisdiction_key: 'census:129054',
          office_type_id: 'township-officer',
          seats: 1,
          body_size: 1,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(2);
    expect(out.removed).toBe(3);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual([
      ['mn-castle-rock-board', 5, 5],
      ['mn-eureka-board', 5, 5],
      ['mn-bridgewater-treasurer', 1, 1],
      ['mn-forest-board', 3, 3],
    ]);
    expect(out.officeRefs.map((r) => [r.slug, r.seats, r.body_size])).toEqual([
      ['mn-castle-rock-board', 5, 5],
      ['mn-eureka-board', 5, 5],
      ['mn-bridgewater-treasurer', 1, 1],
      ['mn-forest-board', 3, 3],
    ]);
  });

  it('loads verified California special-district, school-board, and county-education sizes and supports replaces_default', async () => {
    const file = await loadVerifiedBoardSizes();
    const ca = verifiedBoardSizesForState(file, 'CA');

    // Verified California special districts (fire protection, rec & park, water, library)
    expect(ca.sizes.get('census:143238|special-district-other')?.seats).toBe(5); // Weaverville Fire
    expect(ca.sizes.get('census:218290|special-district-other')?.seats).toBe(9); // Coffee Creek Fire
    expect(ca.sizes.get('census:204028|special-district-other')?.seats).toBe(7); // Southern Marin Fire
    expect(ca.sizes.get('census:205887|special-district-other')?.seats).toBe(3); // Independence Fire
    expect(ca.sizes.get('census:201443|special-district-other')?.seats).toBe(7); // Santa Clara Valley Water
    expect(ca.sizes.get('census:142006|special-district-other')?.seats).toBe(5); // Del Norte County Library

    // Verified California county boards of education, superintendents, and 7-seat unified school boards
    expect(ca.sizes.get('census:123083|school-board')?.seats).toBe(7); // Alameda County BOE
    expect(ca.sizes.get('census:123083|school-superintendent')?.seats).toBe(1);
    expect(ca.sizes.get('census:101250|school-board')).toMatchObject({
      seats: 7,
      replacesDefault: true,
    }); // Los Angeles Unified
    expect(ca.sizes.get('census:178377|school-board')).toMatchObject({
      seats: 7,
      replacesDefault: true,
    }); // Stockton Unified
    // Supplementary replaces_default rows replace generic base statute_strong_default rows.
    expect(ca.sizes.get('census:210109|school-board')).toMatchObject({
      seats: 7,
      replacesDefault: true,
    }); // Exeter Unified
    expect(ca.sizes.get('census:116006|school-board')).toMatchObject({
      seats: 7,
      replacesDefault: true,
    }); // Woodlake Unified

    // Appointed Los Angeles County Board of Education is removed; held/excluded boards are absent.
    expect(ca.removals.get('census:123085|school-board')?.reason).toBe('appointed_not_elected');
    expect(ca.sizes.has('census:205853|special-district-other')).toBe(false); // Gasquet Fire held
    expect(ca.sizes.has('census:210091|school-board')).toBe(false); // Shasta Union High is 5
    expect(ca.sizes.has('census:194736|school-board')).toBe(false); // Atascadero held

    // replaces_default upgrades a 5-seat template school board to 7 seats while leaving
    // normal non-override entries unable to alter already-sized template offices.
    const merged = mergeVerifiedBoardSizesFiles(
      {
        schema_version: 1,
        sources: [
          {
            url: 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=EDC&sectionNum=35012',
          },
        ],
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
          sources: [
            {
              url: 'https://elections.cdn.sos.ca.gov/county-city-school-district-election-results/2024/school-district.pdf',
            },
          ],
          sizes: [
            {
              state: 'CA',
              unit_key: 'census:210109',
              office_type_id: 'school-board',
              seats: 7,
              basis: 'official_source',
              source: 0,
              replaces_default: true,
              grade: 'A',
            },
          ],
          removals: [],
        },
      ],
    );
    const out = applyVerifiedBoardSizes({
      data: verifiedBoardSizesForState(merged, 'CA'),
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'ca-exeter-unified-school-district-governing-board-member',
          slug: 'ca-exeter-unified-school-district-governing-board-member',
          jurisdiction_key: 'census:210109',
          office_type_id: 'school-board',
          placeholder: false,
          seats: 5,
          body_size: 5,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ca-exeter-unified-school-district-governing-board-member',
          jurisdiction_key: 'census:210109',
          office_type_id: 'school-board',
          seats: 5,
          body_size: 5,
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(1);
    expect(out.offices[0]?.seats).toBe(7);
    expect(out.offices[0]?.body_size).toBe(7);
    expect(out.officeRefs[0]?.seats).toBe(7);
  });

  it('loads verified Alaska school board, borough assembly, and home-rule city sizes with citations', async () => {
    const file = await loadVerifiedBoardSizes();
    const ak = verifiedBoardSizesForState(file, 'AK');

    // Eight Alaska school boards with statutory/ordinance sizes of 7 or 11 seats.
    const sevenSeatSchools = [
      'census:100209', // Ketchikan Gateway Borough School District
      'census:115646', // Haines Borough School District
      'census:115649', // North Slope Borough School District
      'census:115650', // Denali Borough School District
      'census:119215', // Aleutians East Borough School District
      'census:183694', // Valdez City School District
      'census:207417', // Lake and Peninsula Borough School District
    ];
    for (const unitKey of sevenSeatSchools) {
      const entry = ak.sizes.get(`${unitKey}|school-board`);
      expect(entry, unitKey).toMatchObject({
        seats: 7,
        replacesDefault: true,
      });
      expect(entry?.sourceUrl, unitKey).toContain('maps.commerce.alaska.gov');
      expect(entry?.quote, unitKey).toBeTruthy();
    }
    expect(ak.sizes.get('census:115647|school-board')).toMatchObject({
      seats: 11,
      replacesDefault: true,
    });
    // Kenai Peninsula Borough School District graduates from blank placeholder to 9 seats.
    expect(ak.sizes.get('census:160212|school-board')).toMatchObject({
      seats: 9,
      grade: 'A',
    });
    // Yukon-Koyukuk School District keeps its 9-seat template count (never stale 7-seat polygon).
    expect(ak.sizes.has('census:226329|school-board')).toBe(false);

    // Six Alaska boroughs (North Slope upgraded from stale 7 to 11; Denali 7 from borough page).
    expect(ak.sizes.get('census:211265|county-commission')).toMatchObject({
      seats: 11,
      replacesDefault: true,
    });
    expect(ak.sizes.get('census:137157|county-commission')?.seats).toBe(11);
    expect(ak.sizes.get('census:122699|county-commission')?.seats).toBe(7);
    expect(ak.sizes.get('census:122699|county-commission')?.sourceUrl).toContain(
      'denaliborough.org',
    );
    expect(ak.sizes.get('census:213917|county-commission')?.seats).toBe(6);
    expect(ak.sizes.get('census:219910|county-commission')?.seats).toBe(6);
    expect(ak.sizes.get('census:239781|city-council')?.seats).toBe(6);
    // Kodiak Island and Lake and Peninsula assemblies remain 7 seats (never downgraded to 6).
    expect(ak.sizes.get('census:193065|county-commission')?.seats).toBe(7);
    expect(ak.sizes.get('census:207526|county-commission')?.seats).toBe(7);
    // Four home-rule cities (Valdez, Seward, Palmer, Kenai) carry 6 council seats.
    for (const unitKey of ['census:122726', 'census:189580', 'census:193066', 'census:194907']) {
      expect(ak.sizes.get(`${unitKey}|city-council`)?.seats, unitKey).toBe(6);
    }

    // Applying AK sizes graduates Kenai Peninsula School District and upgrades North Slope Assembly.
    const out = applyVerifiedBoardSizes({
      data: ak,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'ak-kenai-peninsula-borough-school-district',
          slug: 'ak-kenai-peninsula-borough-school-district',
          jurisdiction_key: 'census:160212',
          office_type_id: 'school-board',
          title: 'Kenai Peninsula Borough School District',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ak-north-slope-borough-assembly',
          slug: 'ak-north-slope-borough-assembly',
          jurisdiction_key: 'census:211265',
          office_type_id: 'county-commission',
          title: 'North Slope Borough Assembly',
          placeholder: false,
          seats: 7,
          body_size: 7,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ak-kenai-peninsula-borough-school-district',
          jurisdiction_key: 'census:160212',
          office_type_id: 'school-board',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: 'ak-north-slope-borough-assembly',
          jurisdiction_key: 'census:211265',
          office_type_id: 'county-commission',
          seats: 7,
          body_size: 7,
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(2);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size, o.placeholder])).toEqual([
      ['ak-kenai-peninsula-borough-school-district', 9, 9, false],
      ['ak-north-slope-borough-assembly', 11, 11, false],
    ]);
  });

  it('loads the 77 checked Maine RSU/MSAD school boards and excludes Great Salt Bay and held WI/SD boards', async () => {
    const file = await loadVerifiedBoardSizes();
    const me = verifiedBoardSizesForState(file, 'ME');
    const meSchoolEntries = [...me.sizes.values()].filter((e) => e.officeTypeId === 'school-board');
    expect(meSchoolEntries).toHaveLength(77);
    expect(meSchoolEntries.reduce((sum, e) => sum + e.seats, 0)).toBe(840);
    // RSU 70 / MSAD 70 carries 13 seats (including Linneus's 3 directors), never the unchecked 10.
    expect(me.sizes.get('census:179713|school-board')?.seats).toBe(13);
    expect(me.sizes.get('census:179713|school-board')?.sourceUrl).toBe(
      'https://www.maine.gov/doe/schools/structure/sau-organization-costsharing/rsu',
    );
    expect(me.sizes.get('census:179713|school-board')?.quote).toBeTruthy();
    // Spot-check key Maine RSU/MSAD pilot units.
    expect(me.sizes.get('census:224164|school-board')?.seats).toBe(9); // RSU 02
    expect(me.sizes.get('census:179722|school-board')?.seats).toBe(12); // RSU 11/MSAD 11
    expect(me.sizes.get('census:210404|school-board')?.seats).toBe(11); // RSU 53/MSAD 53
    expect(me.sizes.get('census:221819|school-board')?.seats).toBe(7); // RSU 01 - LKRSU
    expect(me.sizes.get('census:116760|school-board')?.seats).toBe(23); // RSU 54/MSAD 54

    // Great Salt Bay CSD (replaced by RSU 48) MUST NOT be loaded with seven seats.
    expect(me.sizes.has('census:116752|school-board')).toBe(false);

    // Held Wisconsin and South Dakota boards MUST remain absent (Westby, Chester, Madison, Menomonie).
    const wi = verifiedBoardSizesForState(file, 'WI');
    const sd = verifiedBoardSizesForState(file, 'SD');
    expect(wi.sizes.has('census:183593|school-board')).toBe(false); // Westby Area
    expect(sd.sizes.has('census:210936|school-board')).toBe(false); // Chester Area 39-1
    expect(sd.sizes.has('census:203706|school-board')).toBe(false); // Madison Central 39-2
    expect(wi.sizes.has('census:203871|school-board')).toBe(false); // Madison Metropolitan
    expect(wi.sizes.has('census:203874|school-board')).toBe(false); // Menomonie Area

    // Applying ME sizes graduates unsized seat_count_known: false offices for RSU 70 and SAD 11.
    const out = applyVerifiedBoardSizes({
      data: me,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'me-sad-70-board-of-directors',
          slug: 'me-sad-70-board-of-directors',
          jurisdiction_key: 'census:179713',
          office_type_id: 'school-board',
          title: 'School Administrative District 70 Board of Directors',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'me-sad-11-board-of-directors',
          slug: 'me-sad-11-board-of-directors',
          jurisdiction_key: 'census:179722',
          office_type_id: 'school-board',
          title: 'School Administrative District 11 Board of Directors',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'me-sad-70-board-of-directors',
          jurisdiction_key: 'census:179713',
          office_type_id: 'school-board',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: 'me-sad-11-board-of-directors',
          jurisdiction_key: 'census:179722',
          office_type_id: 'school-board',
          seats: 1,
          body_size: null,
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(2);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size, o.placeholder])).toEqual([
      ['me-sad-70-board-of-directors', 13, 13, false],
      ['me-sad-11-board-of-directors', 12, 12, false],
    ]);
  });
});
