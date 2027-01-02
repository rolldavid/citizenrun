import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { rulesFor } from '@citizenrun/rules';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { parseTxConstableAgency } from '../../sources/state-local-rosters/tx-constables.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { findLostNextVotesAfterBoardSizes } from '../s04-expand.ts';
import { mergeRosterHolders } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import { resolveLocalNextVote } from './local-cycle-next-votes.ts';
import {
  BY_DISTRICT_NO_LINE_NOTE,
  VerifiedBoardSizeRowSchema,
  applyVerifiedBoardSizes,
  computeDistrictLineCoverage,
  findBoardSizeSourceStateMismatches,
  inferBoardSizeSourceState,
  isOklahomaMunicipalResidencyWard,
  loadVerifiedBoardSizes,
  mergeVerifiedBoardSizesFiles,
  normalizeBoardArrangement,
  preserveStaggeredNextVoteAfterBoardSizes,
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
    ).toBe(2295);
    const paMagisterial = file.sizes.filter(
      (r) => r.state === 'PA' && r.office_type_id === 'justice-of-the-peace',
    );
    expect(paMagisterial).toHaveLength(66);
    expect(paMagisterial.reduce((sum, r) => sum + r.seats, 0)).toBe(497);
    expect(paMagisterial.find((r) => r.unit_key === 'census:133449')?.seats).toBe(16);
    expect(paMagisterial.find((r) => r.unit_key === 'census:173742')?.seats).toBe(10);
    expect(paMagisterial.find((r) => r.unit_key === 'census:193970')?.seats).toBe(45);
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
    // South Dakota has all 66 county boards verified (322 seats total), including Todd and Oglala Lakota.
    const sdCountyBoards = file.sizes.filter(
      (r) => r.state === 'SD' && r.office_type_id === 'county-commission',
    );
    expect(sdCountyBoards).toHaveLength(66);
    expect(sdCountyBoards.reduce((sum, r) => sum + r.seats, 0)).toBe(322);
    // Nebraska expanded commissioner boards and verified at-large boards.
    for (const [unitKey, expectedSeats] of [
      ['census:108352', 7], // Adams
      ['census:169502', 7], // Hall
      ['census:130181', 7], // Kearney
      ['census:169509', 5], // Otoe
      ['census:139090', 5], // Antelope
      ['census:169515', 5], // Sarpy
      ['census:169521', 5], // Webster
      ['census:190788', 5], // York
      ['census:169491', 5], // Dakota (at large)
      ['census:130179', 3], // Hooker (at large)
      ['census:169519', 3], // Thayer (at large)
    ] as const) {
      expect(
        file.sizes.find(
          (r) =>
            r.state === 'NE' && r.unit_key === unitKey && r.office_type_id === 'county-commission',
        )?.seats,
        unitKey,
      ).toBe(expectedSeats);
    }
    expect(file.removals.filter((r) => r.reason === 'chosen_by_the_board').length).toBe(70);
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
    // Ballot-proven Michigan city council sizes from data/board-size-rules/mi-ia-ballot-offices.yaml
    // (summed across two elections or explicit full-board / staggered-term ballot rules; never doubled).
    for (const [unitKey, expectedSeats] of [
      ['census:194783', 6], // Muskegon
      ['census:166754', 6], // Muskegon Heights
      ['census:166756', 8], // Norton Shores
      ['census:166755', 5], // Roosevelt Park
      ['census:106378', 6], // Whitehall
      ['census:211742', 5], // Bloomfield Hills
      ['census:208314', 7], // Clawson
      ['census:194784', 5], // Farmington
      ['census:208316', 5], // Lathrup Village
      ['census:106385', 7], // Rochester
      ['census:166773', 7], // Southfield
    ] as const) {
      const entry = file.sizes.find(
        (r) => r.state === 'MI' && r.unit_key === unitKey && r.office_type_id === 'city-council',
      );
      expect(entry?.seats, unitKey).toBe(expectedSeats);
    }
    // Berkley, Ferndale, and Royal Oak are verified from the full sitting Oakland County directory
    // roster (il-mi-wi-sc-county-book-sizes.yaml), never guessed by doubling a single ballot.
    for (const [unitKey, expectedSeats] of [
      ['census:166758', 6], // Berkley
      ['census:204665', 4], // Ferndale
      ['census:166767', 6], // Royal Oak
    ] as const) {
      const entry = file.sizes.find(
        (r) => r.state === 'MI' && r.unit_key === unitKey && r.office_type_id === 'city-council',
      );
      expect(entry?.seats, unitKey).toBe(expectedSeats);
      expect(file.sources[entry?.source ?? -1]?.url, unitKey).toContain(
        '2026-oakland-county-directory',
      );
    }
    // County handbook board sizes from data/board-size-rules/il-mi-wi-sc-county-book-sizes.yaml.
    for (const [state, unitKey, officeTypeId, expectedSeats] of [
      ['IL', 'census:102676', 'city-council', 6], // Mason town
      ['MI', 'census:128508', 'township-board', 4], // Addison township
      ['MI', 'census:128546', 'township-board', 4], // Owosso township
      ['MI', 'census:201924', 'city-council', 7], // Owosso city
      ['WI', 'census:209884', 'township-board', 5], // Jefferson town
      ['WI', 'census:177269', 'city-council', 4], // Lac La Belle village
      ['WI', 'census:177158', 'city-council', 5], // Fort Atkinson city
      ['WI', 'census:202816', 'city-council', 8], // Jefferson city
      ['WI', 'census:115093', 'city-council', 6], // Durand city
    ] as const) {
      const entry = file.sizes.find(
        (r) => r.state === state && r.unit_key === unitKey && r.office_type_id === officeTypeId,
      );
      expect(entry?.seats, `${state}|${unitKey}`).toBe(expectedSeats);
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
    expect(
      file.sources.some((src) => {
        const host = new URL(src.url).hostname.toLowerCase();
        return host === 'mma.org' || host.endsWith('.mma.org');
      }),
    ).toBe(false);
    expect(
      file.sizes.filter((r) => r.state === 'MA' && r.basis !== 'charter_or_official_record'),
    ).toEqual([]);
    // Nebraska council repairs (four wards, two members per ward) and verified council sizes.
    for (const [unitKey, expectedSeats] of [
      ['census:184189', 8], // Columbus
      ['census:208710', 8], // Fairbury
      ['census:208727', 8], // Gering
      ['census:204902', 8], // Seward
      ['census:208729', 5], // Scottsbluff
      ['census:184191', 10], // Grand Island
      ['census:169523', 8], // Hastings
      ['census:169656', 8], // Norfolk
      ['census:204893', 8], // O'Neill
      ['census:169575', 4], // Broken Bow
      ['census:208730', 4], // Rushville
      ['census:130277', 4], // Indianola
      ['census:130214', 4], // Sargent
      ['census:208705', 4], // Wymore
    ] as const) {
      const council = file.sizes.find(
        (r) => r.state === 'NE' && r.unit_key === unitKey && r.office_type_id === 'city-council',
      );
      expect(council?.seats, unitKey).toBe(expectedSeats);
    }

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
      48,
    );
    expect(file.sizes.filter((r) => r.state === 'VA' && r.mayor_in_number === true)).toHaveLength(
      17,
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

    // California verified five-seat public utility districts and three-seat River Pines PUD.
    for (const [unitKey, expectedSeats] of [
      ['census:100847', 5], // Heber PUD
      ['census:101043', 5], // Fallbrook PUD
      ['census:123223', 5], // South Tahoe PUD
      ['census:137409', 5], // Tahoe City PUD
      ['census:141886', 5], // Kirkwood Meadows PUD
      ['census:141906', 5], // Lake Oroville Area PUD
      ['census:142537', 5], // Donner Summit PUD
      ['census:142606', 5], // Forest Hill PUD
      ['census:143363', 5], // Olivehurst PUD
      ['census:205949', 5], // Bolinas Community PUD
      ['census:211641', 5], // Mariposa PUD
      ['census:224700', 5], // Herlong PUD
      ['census:100772', 3], // River Pines PUD
    ] as const) {
      const entry = file.sizes.find(
        (r) =>
          r.state === 'CA' && r.unit_key === unitKey && r.office_type_id === 'public-power-board',
      );
      expect(entry?.seats, unitKey).toBe(expectedSeats);
      expect(entry?.replaces_default, unitKey).toBe(true);
    }

    // California verified seven-seat school and special district boards (second proof, replaces_default).
    for (const [unitKey, officeTypeId] of [
      ['census:202969', 'school-board'], // Madera Unified
      ['census:115904', 'school-board'], // Coachella Valley Unified
      ['census:178342', 'school-board'], // River Delta Joint Unified
      ['census:115948', 'school-board'], // Gilroy Unified
      ['census:210088', 'school-board'], // Santa Clara Unified
      ['census:141962', 'water-district-board'], // Byron-Bethany Irrigation District
      ['census:143321', 'water-district-board'], // Ojai Valley Sanitary District
    ] as const) {
      const entry = file.sizes.find(
        (r) => r.state === 'CA' && r.unit_key === unitKey && r.office_type_id === officeTypeId,
      );
      expect(entry?.seats, unitKey).toBe(7);
      expect(entry?.replaces_default, unitKey).toBe(true);
    }

    // South Carolina municipal council sizes verified from MASC profiles (includes 32 added open towns).
    const scMascSizes = file.sizes.filter(
      (r) =>
        r.state === 'SC' &&
        r.office_type_id === 'city-council' &&
        (file.sources[r.source]?.url ?? '').startsWith('https://www.masc.sc/municipality/'),
    );
    expect(scMascSizes.length).toBeGreaterThanOrEqual(81);
    for (const [unitKey, expectedSeats] of [
      ['census:112855', 4], // Donalds
      ['census:134460', 4], // Norway
      ['census:174930', 6], // Bishopville
      ['census:184058', 8], // Batesburg-Leesville
      ['census:184061', 4], // Elloree
      ['census:202550', 6], // Mauldin
      ['census:212110', 6], // McCormick
      ['census:225091', 4], // Bowman
    ] as const) {
      const row = scMascSizes.find((r) => r.unit_key === unitKey);
      expect(row?.seats, unitKey).toBe(expectedSeats);
      expect(row?.mayor_in_number, unitKey).toBeUndefined();
    }

    // Colorado verified seven-seat fire protection districts and Grand Valley Drainage District.
    const southMetro = file.sizes.find(
      (r) =>
        r.state === 'CO' &&
        r.unit_key === 'census:183658' &&
        r.office_type_id === 'fire-district-board',
    );
    expect(southMetro?.seats).toBe(7);
    expect(southMetro?.replaces_default).toBe(true);
    expect(file.sources[southMetro?.source ?? -1]?.url).toBe(
      'https://www.southmetro.org/board-of-directors-election-information',
    );

    const monumentFire = file.sizes.find(
      (r) =>
        r.state === 'CO' &&
        r.unit_key === 'census:236598' &&
        r.office_type_id === 'fire-district-board',
    );
    expect(monumentFire?.seats).toBe(7);
    expect(monumentFire?.replaces_default).toBe(true);
    expect(file.sources[monumentFire?.source ?? -1]?.url).toBe(
      'https://www.monumentfire.org/board-and-finances',
    );

    const grandValley = file.sizes.find(
      (r) =>
        r.state === 'CO' &&
        r.unit_key === 'census:143878' &&
        r.office_type_id === 'special-district-other',
    );
    expect(grandValley?.seats).toBe(3);
    expect(grandValley?.arrangement).toBe('district');
    expect(file.sources[grandValley?.source ?? -1]?.url).toBe(
      'https://olls.info/crs/crs2026-title-37.htm',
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
      (row) =>
        row.state === 'TX' &&
        row.office_type_id === 'special-district-other' &&
        row.basis === 'statute_fixed',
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

    // Panhandle Groundwater Conservation District (9 elected precinct directors, May 2025/2027 stagger).
    const panhandle = file.sizes.find(
      (row) => row.state === 'TX' && row.unit_key === 'census:135353',
    );
    expect(panhandle).toBeDefined();
    expect(panhandle?.seats).toBe(9);
    expect(panhandle?.body_size).toBe(9);
    expect(panhandle?.arrangement).toBe('district');
    expect(panhandle?.schedule).toBe('tx_district_may_odd');
    expect(panhandle?.groups?.map((g) => [g.group, g.seats, g.first])).toEqual([
      ['A', 5, 2025],
      ['B', 4, 2027],
    ]);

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
      ['wa-central-pierce-fire-and-rescue-commissioner', 12, 12],
    ]);
    expect(out.removedSlugs.has('wa-eastside-fire-and-rescue-commissioner')).toBe(true);
  });

  it('loads Minnesota five-seat township board overrides and targeted appointed officer removals', async () => {
    const file = await loadVerifiedBoardSizes();
    const mn = verifiedBoardSizesForState(file, 'MN');

    // Castle Rock, Eureka, Pokegama, Eckles, Turtle River, and Monticello each have 5-seat boards.
    for (const unitKey of [
      'census:106996',
      'census:167892',
      'census:129022',
      'census:106950',
      'census:167758',
      'census:168550',
    ]) {
      const entry = mn.sizes.get(`${unitKey}|township-board`);
      expect(entry?.seats, unitKey).toBe(5);
      expect(entry?.replacesDefault, unitKey).toBe(true);
    }

    // All 12 verified appointed MN township clerk/treasurer offices are registered with template_key.
    const expectedRemovals: readonly (readonly [string, string])[] = [
      ['census:129053', 'town-clerk'], // Bridgewater Clerk
      ['census:129054', 'town-clerk'], // Forest Clerk
      ['census:168349', 'town-clerk'], // Northfield Clerk
      ['census:129056', 'town-clerk'], // Webster Clerk
      ['census:129054', 'town-treasurer'], // Forest Treasurer
      ['census:168550', 'town-treasurer'], // Monticello Treasurer
      ['census:128849', 'town-clerk'], // Franconia Clerk
      ['census:202010', 'town-clerk'], // Amador Clerk
      ['census:168387', 'town-clerk'], // Fredenberg Clerk
      ['census:168387', 'town-treasurer'], // Fredenberg Treasurer
      ['census:168389', 'town-clerk'], // Gnesen Clerk
      ['census:168389', 'town-treasurer'], // Gnesen Treasurer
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

  it('graduates Michigan large-township trustees by template_key with full board body_size alongside Supervisor', async () => {
    const file = await loadVerifiedBoardSizes();
    const mi = verifiedBoardSizesForState(file, 'MI');
    expect(
      mi.sizes.get('census:167127|township-board|mi-muni-large-township-trustees'),
    ).toMatchObject({
      seats: 4,
      bodySize: 7,
    });
    expect(
      mi.sizes.get('census:167062|township-board|mi-muni-large-township-trustees'),
    ).toMatchObject({
      seats: 2,
      bodySize: 5,
    });

    const out = applyVerifiedBoardSizes({
      data: mi,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'mi-macomb-township-supervisor',
          slug: 'mi-macomb-township-supervisor',
          jurisdiction_key: 'census:167127',
          office_type_id: 'township-board',
          placeholder: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'mi-macomb-township-trustee',
          slug: 'mi-macomb-township-trustee',
          jurisdiction_key: 'census:167127',
          office_type_id: 'township-board',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'mi-napoleon-township-supervisor',
          slug: 'mi-napoleon-township-supervisor',
          jurisdiction_key: 'census:167062',
          office_type_id: 'township-board',
          placeholder: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'mi-napoleon-township-trustee',
          slug: 'mi-napoleon-township-trustee',
          jurisdiction_key: 'census:167062',
          office_type_id: 'township-board',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'mi-macomb-township-supervisor',
          jurisdiction_key: 'census:167127',
          office_type_id: 'township-board',
          template_key: 'mi-muni-township-supervisor',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: 'mi-macomb-township-trustee',
          jurisdiction_key: 'census:167127',
          office_type_id: 'township-board',
          template_key: 'mi-muni-large-township-trustees',
          seats: 1,
          body_size: null,
          seat_count_known: false,
        }),
        sampleRef({
          slug: 'mi-napoleon-township-supervisor',
          jurisdiction_key: 'census:167062',
          office_type_id: 'township-board',
          template_key: 'mi-muni-township-supervisor',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: 'mi-napoleon-township-trustee',
          jurisdiction_key: 'census:167062',
          office_type_id: 'township-board',
          template_key: 'mi-muni-large-township-trustees',
          seats: 1,
          body_size: null,
          seat_count_known: false,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(2);
    const macombTrustee = out.offices.find((o) => o.slug === 'mi-macomb-township-trustee');
    const napoleonTrustee = out.offices.find((o) => o.slug === 'mi-napoleon-township-trustee');
    expect([
      macombTrustee?.seats,
      macombTrustee?.body_size,
      macombTrustee?.seat_count_known,
    ]).toEqual([4, 7, undefined]);
    expect([
      napoleonTrustee?.seats,
      napoleonTrustee?.body_size,
      napoleonTrustee?.seat_count_known,
    ]).toEqual([2, 5, undefined]);
    const macombSupervisor = out.offices.find((o) => o.slug === 'mi-macomb-township-supervisor');
    expect([macombSupervisor?.seats, macombSupervisor?.body_size]).toEqual([1, null]);
  });

  it('loads Pennsylvania grade A and B municipal constable sizes from board-size-rules without disturbing held units', async () => {
    const file = await loadVerifiedBoardSizes();
    const pa = verifiedBoardSizesForState(file, 'PA');
    expect(pa.sizes.get('census:174099|county-row-other|city-constable')).toMatchObject({
      seats: 1,
      grade: 'A',
    });
    expect(pa.sizes.get('census:174015|county-row-other|city-constable')).toMatchObject({
      seats: 19,
      grade: 'A',
    });
    expect(pa.sizes.get('census:191350|county-row-other|city-constable')).toMatchObject({
      seats: 3,
      grade: 'B',
    });
    expect(pa.sizes.get('census:174551|county-row-other|township-constable')).toMatchObject({
      seats: 1,
      grade: 'B',
    });
    // Held rows (such as Abington township and Akron borough) are never loaded.
    expect(pa.sizes.get('census:174627|county-row-other|township-constable')).toBeUndefined();
    expect(pa.sizes.get('census:202473|county-row-other|city-constable')).toBeUndefined();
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

  it('holds verified IA (119: 97 Clarity + 22 audit-resolved), MN (181), and CA (45) school boards while excluding remaining anomalous and special-election cases', async () => {
    const file = await loadVerifiedBoardSizes();

    // Iowa: 97 Clarity-verified 7-seat school boards plus 22 audit-resolved boards (12 seven-seat
    // and 10 five-seat) with replaces_default: true.
    const iaSchools = file.sizes.filter(
      (r) => r.state === 'IA' && r.office_type_id === 'school-board',
    );
    expect(iaSchools).toHaveLength(119);
    expect(
      iaSchools.every((r) => (r.seats === 5 || r.seats === 7) && r.replaces_default === true),
    ).toBe(true);
    const iaSeatsByKey = new Map(iaSchools.map((r) => [r.unit_key, r.seats]));
    const auditResolvedIa: readonly [string, 5 | 7][] = [
      ['census:185438', 7], // Albia
      ['census:179387', 7], // Clarke
      ['census:201790', 7], // Clear Creek-Amana
      ['census:203163', 7], // Colfax-Mingo
      ['census:210312', 5], // Dike-New Hartford
      ['census:179454', 5], // East Marshall
      ['census:116582', 7], // Forest City
      ['census:116546', 7], // Fort Madison
      ['census:179428', 5], // Gilmore City-Bradgate
      ['census:126840', 7], // Grinnell-Newburg
      ['census:104602', 7], // Hampton-Dumont
      ['census:185441', 5], // Lawton-Bronson
      ['census:179403', 5], // Maquoketa Valley
      ['census:179424', 7], // Mount Pleasant
      ['census:179410', 7], // North Fayette Valley
      ['census:179501', 7], // North Iowa
      ['census:104607', 7], // PCM
      ['census:203160', 5], // Panorama
      ['census:201786', 5], // South Hamilton
      ['census:211533', 5], // Southeast Warren
      ['census:116568', 5], // Underwood
      ['census:203156', 5], // West Central
    ];
    for (const [unitKey, expectedSeats] of auditResolvedIa) {
      expect(iaSeatsByKey.get(unitKey), `IA audit-resolved board: ${unitKey}`).toBe(expectedSeats);
    }

    // Michigan district libraries: 32 appointed boards removed with source URLs (plus 91 appointed
    // Michigan special districts in non-elected-special-districts.yaml); Brighton Area, Cromaine,
    // Paw Paw, Plymouth, Ypsilanti, and Sanilac carry 7 seats under MCL 397.181.
    const miAppointedRemovals = file.removals.filter(
      (r) =>
        r.state === 'MI' &&
        r.office_type_id === 'special-district-other' &&
        r.reason === 'appointed_not_elected',
    );
    const miLibraryRemovals = miAppointedRemovals.filter((r) => r.proof_strength === undefined);
    expect(miLibraryRemovals).toHaveLength(32);
    expect(miAppointedRemovals).toHaveLength(123);
    expect(miAppointedRemovals.some((r) => r.unit_key === 'census:149750')).toBe(false); // Brighton stays elected
    expect(miAppointedRemovals.some((r) => r.unit_key === 'census:217063')).toBe(false); // Sanilac has 7
    for (const unitKey of [
      'census:149750', // Brighton Area District Library
      'census:128588', // Cromaine District Library
      'census:128609', // Paw Paw District Library
      'census:149813', // Plymouth Library District
      'census:128610', // Ypsilanti District Library
      'census:217063', // Sanilac District Library
    ]) {
      expect(
        file.sizes.find(
          (r) =>
            r.state === 'MI' &&
            r.unit_key === unitKey &&
            r.office_type_id === 'special-district-other',
        )?.seats,
        unitKey,
      ).toBe(7);
    }

    // Wisconsin school boards: at least 350 verified boards, every size a legal Wis. Stat. 120.01/120.02 size (3, 5, 7, 9, or 11).
    const wiSchools = file.sizes.filter(
      (r) => r.state === 'WI' && r.office_type_id === 'school-board',
    );
    expect(wiSchools.length).toBeGreaterThanOrEqual(350);
    const legalWiSizes = new Set([3, 5, 7, 9, 11]);
    expect(wiSchools.every((r) => legalWiSizes.has(r.seats))).toBe(true);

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
    const caSevenReplacing = caSeven.filter((r) => r.replaces_default === true);
    expect(caSevenReplacing.length).toBeGreaterThanOrEqual(45);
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

    // Verified New York school boards from data/board-size-rules/ny-school-boards.yaml
    // (95 newly graduated + 4 already in verified-board-sizes.yaml = 99 boards, 681 seats).
    for (const [unitKey, expected] of [
      ['census:188441', 7], // Hilton CSD
      ['census:117844', 7], // Brighton CSD
      ['census:181589', 9], // Canandaigua City SD
      ['census:202270', 7], // Fairport CSD
      ['census:181552', 9], // East Irondequoit CSD
      ['census:117873', 9], // Baldwinsville CSD
      ['census:181568', 7], // Hicksville UFSD
      ['census:117812', 7], // Evans-Brant CSD (Lake Shore)
      ['census:117791', 9], // Pine Valley CSD (South Dayton)
      ['census:117803', 5], // Franklin CSD
    ] as const) {
      expect(sizeOf('NY', unitKey, 'school-board'), unitKey).toBe(expected);
    }
  });

  it('loads all 66 PA Magisterial District Judge size rows (497 seats) with zero collisions against verified-board-sizes.yaml', async () => {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { parseYamlWith } = await import('../../lib/yaml.ts');
    const { repoRoot } = await import('../shared/repo.ts');
    const { VerifiedBoardSizesFileSchema } = await import('./board-sizes.ts');

    const root = repoRoot();
    const [baseText, paText] = await Promise.all([
      readFile(join(root, 'data', 'verified-board-sizes.yaml'), 'utf8'),
      readFile(join(root, 'data', 'board-size-rules', 'pa-magisterial-judges.yaml'), 'utf8'),
    ]);
    const base = parseYamlWith(
      baseText,
      'data/verified-board-sizes.yaml',
      VerifiedBoardSizesFileSchema,
    );
    const pa = parseYamlWith(
      paText,
      'data/board-size-rules/pa-magisterial-judges.yaml',
      VerifiedBoardSizesFileSchema,
    );

    expect(pa.sizes).toHaveLength(66);
    expect(pa.sizes.reduce((sum, row) => sum + row.seats, 0)).toBe(497);
    expect(pa.sizes.find((row) => row.unit_key === 'census:133449')?.seats).toBe(16);
    expect(pa.sizes.find((row) => row.unit_key === 'census:173742')?.seats).toBe(10);
    expect(pa.sizes.find((row) => row.unit_key === 'census:193970')?.seats).toBe(45);

    const baseKeys = new Set(
      base.sizes.map((row) => `${row.state}|${row.unit_key}|${row.office_type_id}`),
    );
    const collisions = pa.sizes
      .map((row) => `${row.state}|${row.unit_key}|${row.office_type_id}`)
      .filter((key) => baseKeys.has(key));
    expect(collisions).toEqual([]);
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

  it('loads 90 Connecticut school board sizes and 47 town board template-key overrides cleanly with zero conflicts', async () => {
    const file = await loadVerifiedBoardSizes();
    const ct = verifiedBoardSizesForState(file, 'CT');
    const ctSchools = file.sizes.filter(
      (r) =>
        r.state === 'CT' && r.office_type_id === 'school-board' && r.template_key === undefined,
    );
    const ctTemplateOverrides = file.sizes.filter(
      (r) => r.state === 'CT' && r.template_key !== undefined,
    );

    // 90 newly verified school boards (plus 14 previously in verified-board-sizes.yaml = 104 total),
    // leaving the 37 unconfirmed CT school boards untouched.
    expect(ctSchools.length).toBe(104);
    expect(ctTemplateOverrides.length).toBe(47);
    expect(ct.sizesByTemplateKey?.size).toBe(47);
    expect(
      ctTemplateOverrides.filter((r) => r.template_key === 'town-board-of-finance'),
    ).toHaveLength(22);
    expect(
      ctTemplateOverrides.filter((r) => r.template_key === 'town-board-of-assessment-appeals'),
    ).toHaveLength(13);
    expect(ctTemplateOverrides.filter((r) => r.template_key === 'town-selectmen')).toHaveLength(12);
    expect(ctTemplateOverrides.every((r) => r.replaces_default === true)).toBe(true);

    // Spot-check verified CT school boards from SOTS Register + 1992 Census agreement.
    expect(ct.sizes.get('census:116062|school-board')?.seats).toBe(7); // Ansonia
    expect(ct.sizes.get('census:116059|school-board')?.seats).toBe(11); // Danbury
    expect(ct.sizes.get('census:101698|school-board')?.seats).toBe(10); // Milford
    expect(ct.sizes.get('census:101711|school-board')?.seats).toBe(6); // Wilton

    // Spot-check template-key overrides: Haddam finance verified at 7 regular members on town page,
    // Andover selectmen at 4 (excluding separate First Selectman), Avon assessment appeals at 5.
    expect(
      ct.sizesByTemplateKey?.get('census:193137|township-officer|town-board-of-finance')?.seats,
    ).toBe(7);
    expect(
      ct.sizesByTemplateKey?.get('census:193137|township-officer|town-board-of-finance')?.sourceUrl,
    ).toBe('https://www.haddam.org/board-of-finance');
    expect(ct.sizesByTemplateKey?.get('census:161508|township-board|town-selectmen')?.seats).toBe(
      4,
    );
    expect(
      ct.sizesByTemplateKey?.get('census:161463|township-officer|town-board-of-assessment-appeals')
        ?.seats,
    ).toBe(5);

    // Apply overrides onto a CT town carrying multiple township-officer and township-board offices:
    // only the targeted template_key offices change, leaving First Selectman and Town Clerk untouched.
    const andoverFirst = sampleOffice({
      source_key: 'ct-andover-first-selectman',
      slug: 'ct-andover-first-selectman',
      jurisdiction_key: 'census:161508',
      office_type_id: 'township-board',
      title: 'First selectman, Andover town',
      placeholder: false,
      seats: 1,
      body_size: 1,
    });
    const andoverSel = sampleOffice({
      source_key: 'ct-andover-selectmen',
      slug: 'ct-andover-selectmen',
      jurisdiction_key: 'census:161508',
      office_type_id: 'township-board',
      title: 'Selectman, Andover town',
      placeholder: false,
      seats: 2,
      body_size: 2,
    });
    const andoverBof = sampleOffice({
      source_key: 'ct-andover-finance',
      slug: 'ct-andover-finance',
      jurisdiction_key: 'census:161508',
      office_type_id: 'township-officer',
      title: 'Board of finance member, Andover town',
      placeholder: false,
      seats: 6,
      body_size: 6,
    });
    const andoverClerk = sampleOffice({
      source_key: 'ct-andover-clerk',
      slug: 'ct-andover-clerk',
      jurisdiction_key: 'census:161508',
      office_type_id: 'township-officer',
      title: 'Town clerk, Andover town',
      placeholder: false,
      seats: 1,
      body_size: 1,
    });
    const refs = [
      sampleRef({
        slug: andoverFirst.slug,
        template_key: 'town-first-selectman',
        office_type_id: 'township-board',
        jurisdiction_key: 'census:161508',
        seats: 1,
      }),
      sampleRef({
        slug: andoverSel.slug,
        template_key: 'town-selectmen',
        office_type_id: 'township-board',
        jurisdiction_key: 'census:161508',
        seats: 2,
      }),
      sampleRef({
        slug: andoverBof.slug,
        template_key: 'town-board-of-finance',
        office_type_id: 'township-officer',
        jurisdiction_key: 'census:161508',
        seats: 6,
      }),
      sampleRef({
        slug: andoverClerk.slug,
        template_key: 'town-clerk',
        office_type_id: 'township-officer',
        jurisdiction_key: 'census:161508',
        seats: 1,
      }),
    ];
    const applied = applyVerifiedBoardSizes({
      data: ct,
      offices: [andoverFirst, andoverSel, andoverBof, andoverClerk],
      officeRefs: refs,
      officePowers: [],
      checkedAt: '2026-12-27T00:00:00.000Z',
    });
    expect(applied.sized).toBe(2);
    expect(applied.offices.map((o) => [o.slug, o.seats])).toEqual([
      ['ct-andover-first-selectman', 1],
      ['ct-andover-selectmen', 4],
      ['ct-andover-finance', 7],
      ['ct-andover-clerk', 1],
    ]);
  });

  it('loads Connecticut town board sizes and school board sizes and applies template_key overrides without colliding', async () => {
    const file = await loadVerifiedBoardSizes();
    const ctData = verifiedBoardSizesForState(file, 'CT');
    const ctTemplateOverrides = file.sizes.filter(
      (r) => r.state === 'CT' && r.template_key !== undefined,
    );
    expect(ctTemplateOverrides).toHaveLength(47);
    expect(ctData.sizesByTemplateKey?.size).toBe(47);
    expect(
      file.sizes.filter((r) => r.state === 'CT' && r.office_type_id === 'school-board').length,
    ).toBeGreaterThanOrEqual(104);

    // Avon has both a 5-seat Board of Assessment Appeals and a 7-seat Board of Finance on township-officer.
    const out = applyVerifiedBoardSizes({
      data: ctData,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'ct-avon-baa',
          slug: 'ct-avon-baa',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          title: 'Board of assessment appeals member, Avon town',
          placeholder: false,
          seats: 3,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-avon-bof',
          slug: 'ct-avon-bof',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          title: 'Board of finance member, Avon town',
          placeholder: false,
          seats: 6,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-avon-clerk',
          slug: 'ct-avon-clerk',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          title: 'Town clerk, Avon town',
          placeholder: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-haddam-bof',
          slug: 'ct-haddam-bof',
          jurisdiction_key: 'census:193137',
          office_type_id: 'township-officer',
          title: 'Board of finance member, Haddam town',
          placeholder: false,
          seats: 6,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-andover-selectmen',
          slug: 'ct-andover-selectmen',
          jurisdiction_key: 'census:161508',
          office_type_id: 'township-board',
          title: 'Selectman, Andover town',
          placeholder: false,
          seats: 2,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ct-avon-baa',
          template_key: 'town-board-of-assessment-appeals',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          seats: 3,
        }),
        sampleRef({
          slug: 'ct-avon-bof',
          template_key: 'town-board-of-finance',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          seats: 6,
        }),
        sampleRef({
          slug: 'ct-avon-clerk',
          template_key: 'town-clerk',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          seats: 1,
        }),
        sampleRef({
          slug: 'ct-haddam-bof',
          template_key: 'town-board-of-finance',
          jurisdiction_key: 'census:193137',
          office_type_id: 'township-officer',
          seats: 6,
        }),
        sampleRef({
          slug: 'ct-andover-selectmen',
          template_key: 'town-selectmen',
          jurisdiction_key: 'census:161508',
          office_type_id: 'township-board',
          seats: 2,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(4);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual([
      ['ct-avon-baa', 5, 5],
      ['ct-avon-bof', 7, 7],
      ['ct-avon-clerk', 1, null],
      ['ct-haddam-bof', 7, 7],
      ['ct-andover-selectmen', 4, 4],
    ]);
  });

  it('validates groups seat totals, explicit labels, and term agreement on VerifiedBoardSizeRowSchema', () => {
    const baseRow = {
      state: 'OR',
      unit_key: 'census:154610',
      office_type_id: 'special-district-other',
      seats: 3,
      basis: 'official_source' as const,
      source: 0,
    };

    expect(
      VerifiedBoardSizeRowSchema.safeParse({
        ...baseRow,
        groups: [
          { seats: 1, every: 4, first: 2027 },
          { seats: 2, every: 4, first: 2029 },
        ],
        schedule: 'or_special_district',
        track_set: 'or_special_district',
        term: 4,
      }).success,
    ).toBe(true);

    // Groups sum must equal board size.
    const badSum = VerifiedBoardSizeRowSchema.safeParse({
      ...baseRow,
      groups: [
        { seats: 2, every: 4, first: 2027 },
        { seats: 2, every: 4, first: 2029 },
      ],
    });
    expect(badSum.success).toBe(false);

    // Explicit group labels must be unique.
    const dupLabel = VerifiedBoardSizeRowSchema.safeParse({
      ...baseRow,
      groups: [
        { group: 'A', seats: 1, every: 4, first: 2027 },
        { group: 'A', seats: 2, every: 4, first: 2029 },
      ],
    });
    expect(dupLabel.success).toBe(false);

    // Conflicting term and term_years are rejected; matching values are accepted.
    expect(
      VerifiedBoardSizeRowSchema.safeParse({ ...baseRow, term: 4, term_years: 6 }).success,
    ).toBe(false);
    expect(
      VerifiedBoardSizeRowSchema.safeParse({ ...baseRow, term: 4, term_years: 4 }).success,
    ).toBe(true);
  });

  it('graduates unsized boards and enriches matching already-sized boards with groups, schedule, track_set, and term', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          {
            url: 'https://www.elections.virginia.gov/media/boardpapers/calendar/TC26_31_November.pdf',
            quote: 'Blacksburg: 3 council seats in 2027, 3 in 2029, four-year terms',
          },
          {
            url: 'https://re.bentoncountyor.gov/wp-content/uploads/2025/06/2025May20-Cumulative-Results.pdf',
          },
        ],
        sizes: [
          // Unsized placeholder board gets seats, groups, schedule, track_set, and term.
          {
            state: 'VA',
            unit_key: 'census:176701',
            office_type_id: 'city-council',
            seats: 6,
            basis: 'official_source',
            source: 0,
            groups: [
              { seats: 3, every: 4, first: 2027 },
              { seats: 3, every: 4, first: 2029 },
            ],
            schedule: 'va_november_general',
            track_set: 'va_nonpartisan',
            term: 4,
          },
          // Already-sized board whose size matches gets groups + term_years without touching seats/body_size meta.
          {
            state: 'VA',
            unit_key: 'census:176702',
            office_type_id: 'county-commission',
            seats: 5,
            basis: 'official_source',
            source: 1,
            groups: [
              { group: 'B', seats: 2, every: 4, first: 2027 },
              { seats: 3, every: 4, first: 2029 },
            ],
            term_years: 4,
          },
          // Already-sized board whose size differs without replaces_default is held untouched.
          {
            state: 'VA',
            unit_key: 'census:176703',
            office_type_id: 'school-board',
            seats: 7,
            basis: 'official_source',
            source: 1,
            groups: [
              { seats: 3, every: 4, first: 2027 },
              { seats: 4, every: 4, first: 2029 },
            ],
            schedule: 'va_november_general',
            term_years: 4,
          },
          // Already-sized board with replaces_default: true replaces size and attaches seat plan.
          {
            state: 'VA',
            unit_key: 'census:176704',
            office_type_id: 'school-board',
            seats: 5,
            basis: 'official_source',
            source: 0,
            replaces_default: true,
            groups: [
              { seats: 2, every: 4, first: 2027 },
              { seats: 3, every: 4, first: 2029 },
            ],
            schedule: 'va_november_general',
            term_years: 4,
          },
        ],
        removals: [],
      },
      'VA',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'va-blacksburg-council',
          slug: 'va-blacksburg-council',
          jurisdiction_key: 'census:176701',
          office_type_id: 'city-council',
          placeholder: true,
          term_years: null,
        }),
        sampleOffice({
          source_key: 'va-county-board',
          slug: 'va-county-board',
          jurisdiction_key: 'census:176702',
          office_type_id: 'county-commission',
          placeholder: false,
          seats: 5,
          body_size: 5,
          seats_up_next: 5,
          term_years: null,
        }),
        sampleOffice({
          source_key: 'va-held-school',
          slug: 'va-held-school',
          jurisdiction_key: 'census:176703',
          office_type_id: 'school-board',
          placeholder: false,
          seats: 5,
          body_size: 5,
          term_years: 4,
        }),
        sampleOffice({
          source_key: 'va-replaced-school',
          slug: 'va-replaced-school',
          jurisdiction_key: 'census:176704',
          office_type_id: 'school-board',
          placeholder: false,
          seats: 7,
          body_size: 7,
          seats_up_next: 7,
          term_years: 2,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'va-blacksburg-council',
          jurisdiction_key: 'census:176701',
          office_type_id: 'city-council',
          schedule: null,
          track_set: null,
          term_years: null,
        }),
        sampleRef({
          slug: 'va-county-board',
          jurisdiction_key: 'census:176702',
          office_type_id: 'county-commission',
          seats: 5,
          body_size: 5,
          schedule: 'va_november_general',
          track_set: 'va_nonpartisan',
          term_years: null,
        }),
        sampleRef({
          slug: 'va-held-school',
          jurisdiction_key: 'census:176703',
          office_type_id: 'school-board',
          seats: 5,
          body_size: 5,
          schedule: null,
          term_years: 4,
        }),
        sampleRef({
          slug: 'va-replaced-school',
          jurisdiction_key: 'census:176704',
          office_type_id: 'school-board',
          seats: 7,
          body_size: 7,
          schedule: null,
          term_years: 2,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(2);
    expect(out.planned).toBe(3);
    expect([...out.updatedSlugs]).toEqual([
      'va-blacksburg-council',
      'va-county-board',
      'va-replaced-school',
    ]);

    const blacksburg = out.offices.find((o) => o.slug === 'va-blacksburg-council');
    const blacksburgRef = out.officeRefs.find((r) => r.slug === 'va-blacksburg-council');
    expect(blacksburg?.placeholder).toBe(false);
    expect(blacksburg?.seats).toBe(6);
    expect(blacksburg?.body_size).toBe(6);
    expect(blacksburg?.term_years).toBe(4);
    expect(blacksburg?.field_meta['term_years']?.confidence).toBe('medium');
    expect(blacksburgRef?.schedule).toBe('va_november_general');
    expect(blacksburgRef?.track_set).toBe('va_nonpartisan');
    expect(blacksburgRef?.term_years).toBe(4);
    expect(blacksburgRef?.stagger).toEqual([
      { group: 'A', seats: 3, every: 4, first: 2027 },
      { group: 'B', seats: 3, every: 4, first: 2029 },
    ]);

    const county = out.offices.find((o) => o.slug === 'va-county-board');
    const countyRef = out.officeRefs.find((r) => r.slug === 'va-county-board');
    expect(county?.seats).toBe(5);
    expect(county?.body_size).toBe(5);
    expect(county?.seats_up_next).toBeNull();
    expect(county?.term_years).toBe(4);
    expect(county?.field_meta['seats']).toBeUndefined();
    expect(county?.field_meta['term_years']?.confidence).toBe('low');
    expect(countyRef?.stagger).toEqual([
      { group: 'B', seats: 2, every: 4, first: 2027 },
      { group: 'A', seats: 3, every: 4, first: 2029 },
    ]);

    const held = out.offices.find((o) => o.slug === 'va-held-school');
    const heldRef = out.officeRefs.find((r) => r.slug === 'va-held-school');
    expect(held?.seats).toBe(5);
    expect(heldRef?.stagger).toEqual([]);
    expect(heldRef?.schedule).toBeNull();

    const replaced = out.offices.find((o) => o.slug === 'va-replaced-school');
    const replacedRef = out.officeRefs.find((r) => r.slug === 'va-replaced-school');
    expect(replaced?.seats).toBe(5);
    expect(replaced?.body_size).toBe(5);
    expect(replaced?.seats_up_next).toBeNull();
    expect(replaced?.term_years).toBe(4);
    expect(replacedRef?.seats).toBe(5);
    expect(replacedRef?.schedule).toBe('va_november_general');
    expect(replacedRef?.stagger).toEqual([
      { group: 'A', seats: 2, every: 4, first: 2027 },
      { group: 'B', seats: 3, every: 4, first: 2029 },
    ]);
  });

  it('refuses mismatched groups when mayor_in_number lowers effective seats below the group sum', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/council' }],
        sizes: [
          {
            state: 'VA',
            unit_key: 'census:176799',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'official_source',
            source: 0,
            mayor_in_number: true,
            groups: [
              { seats: 2, every: 4, first: 2027 },
              { seats: 3, every: 4, first: 2029 },
            ],
            term_years: 4,
          },
        ],
        removals: [],
      },
      'VA',
    );
    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'va-t-mayor',
          slug: 'va-t-mayor',
          jurisdiction_key: 'census:176799',
          office_type_id: 'mayor',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'va-t-council',
          slug: 'va-t-council',
          jurisdiction_key: 'census:176799',
          office_type_id: 'city-council',
          placeholder: true,
          term_years: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'va-t-mayor',
          jurisdiction_key: 'census:176799',
          office_type_id: 'mayor',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'va-t-council',
          jurisdiction_key: 'census:176799',
          office_type_id: 'city-council',
          term_years: null,
        }),
      ],
      officePowers: [],
    });
    const council = out.offices.find((o) => o.slug === 'va-t-council');
    const councilRef = out.officeRefs.find((r) => r.slug === 'va-t-council');
    expect(council?.seats).toBe(4);
    expect(council?.term_years).toBe(4);
    // Groups summed to 5, so they are NOT attached to the 4-seat non-mayor council.
    expect(councilRef?.stagger).toEqual([]);
  });

  it('merges modular data/board-size-rules seat-plan fields onto matching base rows while preserving base size precedence', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'board-size-seat-plan-'));
    try {
      await mkdir(join(dir, 'data', 'board-size-rules'), { recursive: true });
      await writeFile(
        join(dir, 'data', 'verified-board-sizes.yaml'),
        [
          'schema_version: 1',
          'sources:',
          '  - url: https://example.gov/base-size',
          'sizes:',
          '  - state: OR',
          '    unit_key: census:154610',
          '    office_type_id: special-district-other',
          '    seats: 3',
          '    basis: official_source',
          '    source: 0',
          'removals: []',
          '',
        ].join('\n'),
      );
      await writeFile(
        join(dir, 'data', 'board-size-rules', 'seat-plans.yaml'),
        [
          'schema_version: 1',
          'sources:',
          '  - url: https://example.gov/county-clerk-plan',
          '    quote: "1 seat in May 2027, 2 seats in May 2029, four-year terms"',
          'sizes:',
          '  - state: OR',
          '    unit_key: census:154610',
          '    office_type_id: special-district-other',
          '    seats: 3',
          '    basis: official_source',
          '    source: 0',
          '    groups:',
          '      - seats: 1',
          '        every: 4',
          '        first: 2027',
          '      - seats: 2',
          '        every: 4',
          '        first: 2029',
          '    schedule: or_special_district',
          '    term: 4',
          'removals: []',
          '',
        ].join('\n'),
      );

      const loaded = await loadVerifiedBoardSizes(dir);
      const stateData = verifiedBoardSizesForState(loaded, 'OR');
      const entry = stateData.sizes.get('census:154610|special-district-other');
      expect(entry?.seats).toBe(3);
      expect(entry?.sourceUrl).toBe('https://example.gov/base-size');
      expect(entry?.seatPlanSourceUrl).toBe('https://example.gov/county-clerk-plan');
      expect(entry?.seatPlanQuote).toBe('1 seat in May 2027, 2 seats in May 2029, four-year terms');
      expect(entry?.schedule).toBe('or_special_district');
      expect(entry?.termYears).toBe(4);
      expect(entry?.groups).toEqual([
        { group: 'A', seats: 1, every: 4, first: 2027 },
        { group: 'B', seats: 2, every: 4, first: 2029 },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('loads verified Oklahoma town board and city council sizes, excludes mayors, and leaves incomplete boards open', async () => {
    const file = await loadVerifiedBoardSizes();
    const okCouncils = file.sizes.filter(
      (r) => r.state === 'OK' && r.office_type_id === 'city-council',
    );
    // 147 existing rows in verified-board-sizes.yaml + 212 in data/board-size-rules/ok-town-councils.yaml.
    expect(okCouncils.length).toBeGreaterThanOrEqual(359);

    const okData = verifiedBoardSizesForState(file, 'OK');
    const sizeOf = (unitKey: string) => okData.sizes.get(`${unitKey}|city-council`)?.seats;

    // Statutory at-large town boards (11 O.S. § 12-102: 3 or 5 trustees) and verified cities.
    for (const [unitKey, expected] of [
      ['census:225089', 5], // Jones town
      ['census:173527', 5], // Luther town
      ['census:133051', 5], // Sperry town
      ['census:191246', 5], // Achille town
      ['census:132969', 3], // Alex town
      ['census:173504', 5], // Spavinaw town
      ['census:173406', 8], // Oilton city (4 wards x 2, excluding mayor)
      ['census:184229', 5], // The Village city (5 wards, not double-counted to 10)
      ['census:173516', 8], // Perry city (Charter: 4 wards x 2, excluding mayor)
      ['census:133032', 8], // Haileyville city (Wards 1-A/B through 4-A/B)
      ['census:111405', 7], // Skiatook city (7 councilors including mayor/vice mayor)
      ['census:173407', 10], // Sapulpa city (5 wards x 2)
      ['census:173553', 5], // Stillwater city (5 at-large council seats; Seat 5 serves as mayor)
      ['census:111340', 2], // Newkirk city (2 commissioners excluding mayor)
      ['census:173561', 5], // Ada city (4 wards + 1 at-large)
      ['census:111395', 5], // Antlers city (4 wards + 1 at-large)
      ['census:173383', 5], // Ardmore city (4 wards + 1 at-large)
      ['census:173400', 5], // Walters city (4 wards + 1 at-large)
      ['census:173587', 4], // Hooker city (4 wards excluding mayor)
      ['census:173431', 4], // Minco city (4 wards excluding mayor)
      ['census:173557', 8], // Hartshorne city (4 wards x 2 excluding mayor)
      ['census:132979', 5], // Holdenville city (4 wards + 1 at-large)
      ['census:205183', 5], // Mannford town (5 trustees)
      ['census:133015', 5], // Morrison town (5 trustees)
      ['census:132980', 8], // Altus city (4 wards x 2 excluding mayor)
      ['census:173523', 8], // Bethany city (4 wards x 2 excluding mayor)
    ] as const) {
      expect(sizeOf(unitKey), unitKey).toBe(expected);
    }

    // Boards with incomplete or unequal ward filings remain unsized rather than under-sized.
    for (const openKey of [
      'census:132999', // Marietta (unequal ward filings, 7 seen)
      'census:173539', // Afton (incomplete town filing, 2 seen)
      'census:187072', // Big Cabin (no complete class)
    ]) {
      expect(sizeOf(openKey), openKey).toBeUndefined();
    }

    // Graduating unsized OK town/city councils unblocks sole-filer and roster seating.
    const targets = [
      { key: 'census:225089', slug: 'ok-jones-town-board-of-trustees', seats: 5 },
      { key: 'census:173527', slug: 'ok-luther-town-board-of-trustees', seats: 5 },
      { key: 'census:132969', slug: 'ok-alex-town-board-of-trustees', seats: 3 },
      { key: 'census:173406', slug: 'ok-oilton-city-city-council', seats: 8 },
    ] as const;

    const graduated = applyVerifiedBoardSizes({
      data: okData,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: targets.map((t) =>
        sampleOffice({
          source_key: t.slug,
          slug: t.slug,
          jurisdiction_key: t.key,
          office_type_id: 'city-council',
          placeholder: false,
          seats: 1,
          seat_count_known: false,
        }),
      ),
      officeRefs: targets.map((t) =>
        sampleRef({
          slug: t.slug,
          jurisdiction_key: t.key,
          office_type_id: 'city-council',
          seats: 1,
          seat_count_known: false,
        }),
      ),
      officePowers: [],
    });

    expect(graduated.sized).toBe(targets.length);
    expect(graduated.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual(
      targets.map((t) => [t.slug, t.seats, t.seats]),
    );
  });

  it('loads Connecticut town board sizes and school board sizes and applies template_key overrides without colliding', async () => {
    const file = await loadVerifiedBoardSizes();
    const ctData = verifiedBoardSizesForState(file, 'CT');
    const ctTemplateOverrides = file.sizes.filter(
      (r) => r.state === 'CT' && r.template_key !== undefined,
    );
    expect(ctTemplateOverrides).toHaveLength(47);
    expect(ctData.sizesByTemplateKey?.size).toBe(47);
    expect(
      file.sizes.filter((r) => r.state === 'CT' && r.office_type_id === 'school-board').length,
    ).toBeGreaterThanOrEqual(104);

    // Avon has both a 5-seat Board of Assessment Appeals and a 7-seat Board of Finance on township-officer.
    const out = applyVerifiedBoardSizes({
      data: ctData,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'ct-avon-baa',
          slug: 'ct-avon-baa',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          title: 'Board of assessment appeals member, Avon town',
          placeholder: false,
          seats: 3,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-avon-bof',
          slug: 'ct-avon-bof',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          title: 'Board of finance member, Avon town',
          placeholder: false,
          seats: 6,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-avon-clerk',
          slug: 'ct-avon-clerk',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          title: 'Town clerk, Avon town',
          placeholder: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-haddam-bof',
          slug: 'ct-haddam-bof',
          jurisdiction_key: 'census:193137',
          office_type_id: 'township-officer',
          title: 'Board of finance member, Haddam town',
          placeholder: false,
          seats: 6,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'ct-andover-selectmen',
          slug: 'ct-andover-selectmen',
          jurisdiction_key: 'census:161508',
          office_type_id: 'township-board',
          title: 'Selectman, Andover town',
          placeholder: false,
          seats: 2,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'ct-avon-baa',
          template_key: 'town-board-of-assessment-appeals',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          seats: 3,
        }),
        sampleRef({
          slug: 'ct-avon-bof',
          template_key: 'town-board-of-finance',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          seats: 6,
        }),
        sampleRef({
          slug: 'ct-avon-clerk',
          template_key: 'town-clerk',
          jurisdiction_key: 'census:161463',
          office_type_id: 'township-officer',
          seats: 1,
        }),
        sampleRef({
          slug: 'ct-haddam-bof',
          template_key: 'town-board-of-finance',
          jurisdiction_key: 'census:193137',
          office_type_id: 'township-officer',
          seats: 6,
        }),
        sampleRef({
          slug: 'ct-andover-selectmen',
          template_key: 'town-selectmen',
          jurisdiction_key: 'census:161508',
          office_type_id: 'township-board',
          seats: 2,
        }),
      ],
      officePowers: [],
    });

    expect(out.sized).toBe(4);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual([
      ['ct-avon-baa', 5, 5],
      ['ct-avon-bof', 7, 7],
      ['ct-avon-clerk', 1, null],
      ['ct-haddam-bof', 7, 7],
      ['ct-andover-selectmen', 4, 4],
    ]);
  });

  it('loads verified West Virginia council sizes without overwriting existing entries or guessing New Cumberland', async () => {
    const file = await loadVerifiedBoardSizes();
    const wv = verifiedBoardSizesForState(file, 'WV');
    // Existing verified WV rows stay intact (Harpers Ferry 5, Huntington 11, Fairmont 8).
    expect(wv.sizes.get('census:176982|city-council')?.seats).toBe(5);
    expect(wv.sizes.get('census:176966|city-council')?.seats).toBe(11);
    expect(wv.sizes.get('census:136398|city-council')?.seats).toBe(8);
    // Newly verified WV towns from wv-municipal-councils.yaml load cleanly.
    expect(wv.sizes.get('census:202808|city-council')?.seats).toBe(8); // Belington
    expect(wv.sizes.get('census:136378|city-council')?.seats).toBe(5); // Philippi
    expect(wv.sizes.get('census:184056|city-council')?.seats).toBe(12); // St. Albans
    // New Cumberland has unverified council size/wards and must remain absent.
    expect(wv.sizes.has('census:136386|city-council')).toBe(false);
    expect(wv.sizes.size).toBeGreaterThanOrEqual(155);
  });

  it('graduates Massachusetts elected town boards by template_key for Freetown, Bedford, Milton, and Natick', async () => {
    const file = await loadVerifiedBoardSizes();
    const ma = verifiedBoardSizesForState(file, 'MA');
    // Verify Freetown, Bedford, Milton, and Natick board sizes load under charter_or_official_record.
    expect(
      ma.sizesByTemplateKey?.get('census:166479|township-officer|town-planning-board')?.seats,
    ).toBe(5);
    expect(
      ma.sizesByTemplateKey?.get('census:166479|township-officer|town-water-sewer-commission')
        ?.seats,
    ).toBe(3);
    expect(
      ma.sizesByTemplateKey?.get('census:183905|township-officer|town-library-trustees')?.seats,
    ).toBe(7);
    expect(
      ma.sizesByTemplateKey?.get('census:183905|township-officer|town-board-of-health')?.seats,
    ).toBe(5);
    expect(
      ma.sizesByTemplateKey?.get('census:166540|township-officer|town-library-trustees')?.seats,
    ).toBe(9);
    expect(
      ma.sizesByTemplateKey?.get('census:166540|township-officer|town-cemetery-commission')?.seats,
    ).toBe(5);
    expect(
      ma.sizesByTemplateKey?.get('census:166540|township-officer|town-constables')?.seats,
    ).toBe(4);
    expect(
      ma.sizesByTemplateKey?.get('census:166526|township-officer|town-parks-recreation')?.seats,
    ).toBe(5);
    expect(
      ma.sizesByTemplateKey?.get('census:166526|township-officer|town-constables')?.seats,
    ).toBe(6);

    // Apply verified sizes to Milton's 7 elected town boards (32 modeled seats total).
    const miltonSpecs = [
      ['ma-milton-assessors', 'town-board-of-assessors', 'Milton town Board of Assessors', 3],
      ['ma-milton-health', 'town-board-of-health', 'Milton town Board of Health', 3],
      ['ma-milton-cemetery', 'town-cemetery-commission', 'Milton town Cemetery Commission', 5],
      ['ma-milton-constables', 'town-constables', 'Milton town Constables', 4],
      ['ma-milton-library', 'town-library-trustees', 'Milton town Library Trustees', 9],
      [
        'ma-milton-parks',
        'town-parks-recreation',
        'Milton town Parks and Recreation Commission',
        3,
      ],
      ['ma-milton-planning', 'town-planning-board', 'Milton town Planning Board', 5],
    ] as const;

    const out = applyVerifiedBoardSizes({
      data: ma,
      checkedAt: '2026-12-28T12:00:00.000Z',
      offices: miltonSpecs.map(([slug, , title]) =>
        sampleOffice({
          source_key: slug,
          slug,
          jurisdiction_key: 'census:166540',
          office_type_id: 'township-officer',
          title,
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
      ),
      officeRefs: miltonSpecs.map(([slug, templateKey]) =>
        sampleRef({
          slug,
          template_key: templateKey,
          jurisdiction_key: 'census:166540',
          office_type_id: 'township-officer',
          seats: 1,
          seat_count_known: false,
        }),
      ),
      officePowers: [],
    });

    expect(out.sized).toBe(7);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size])).toEqual(
      miltonSpecs.map(([slug, , , seats]) => [slug, seats, seats]),
    );
    expect(out.offices.reduce((sum, o) => sum + o.seats, 0)).toBe(32);
  });

  it('clears seats_up_next and stagger when replaces_default expands a staggered Vermont selectboard from 3 to 5 seats', async () => {
    const file = await loadVerifiedBoardSizes();
    const vtData = verifiedBoardSizesForState(file, 'VT');
    const starksboro = sampleOffice({
      slug: 'vt-starksboro-town-selectboard',
      jurisdiction_key: 'census:114407',
      office_type_id: 'township-board',
      seats: 3,
      body_size: 3,
      seats_up_next: 1,
      placeholder: false,
    });
    const starksboroRef = sampleRef({
      slug: 'vt-starksboro-town-selectboard',
      jurisdiction_key: 'census:114407',
      office_type_id: 'township-board',
      seats: 3,
      body_size: 3,
      stagger: [
        { group: 'A', seats: 1, every: 3, first: 2024 },
        { group: 'B', seats: 1, every: 3, first: 2025 },
        { group: 'C', seats: 1, every: 3, first: 2026 },
      ],
    });
    const out = applyVerifiedBoardSizes({
      data: vtData,
      checkedAt: '2026-12-28T00:00:00.000Z',
      today: '2026-12-28',
      offices: [starksboro],
      officeRefs: [starksboroRef],
      officePowers: [],
    });

    expect(out.sized).toBe(1);
    expect(out.offices[0]?.seats).toBe(5);
    expect(out.offices[0]?.body_size).toBe(5);
    expect(out.offices[0]?.seats_up_next).toBeNull();
    expect(out.officeRefs[0]?.stagger).toEqual([]);
  });

  it('loads verified PA 5-supervisor townships, 69 verified First Class Townships without duplicating Mt. Lebanon/Penn Hills, and non-7 boroughs while excluding unverified Grade-B First Class Townships', async () => {
    const file = await loadVerifiedBoardSizes();
    const paData = verifiedBoardSizesForState(file, 'PA');

    // 189 verified 5-supervisor Second Class Townships + 67 verified township-kind First Class Townships = 256 township-board entries.
    const paTownshipBoards = file.sizes.filter(
      (r) => r.state === 'PA' && r.office_type_id === 'township-board',
    );
    expect(paTownshipBoards).toHaveLength(256);

    // Cranberry Twp (Butler County, Second Class, 5 supervisors) and Bristol Twp (First Class, 7 commissioners).
    expect(paData.sizes.get('census:174291|township-board')?.seats).toBe(5);
    // Venango County Cranberry Twp stays at default 3, never set to 5.
    expect(paData.sizes.get('census:174756|township-board')).toBeUndefined();
    expect(paData.sizes.get('census:174278|township-board')?.seats).toBe(7);
    expect(paData.sizes.get('census:133652|township-board')?.seats).toBe(5); // Aleppo Twp (First Class)

    // Unlisted Second Class Township (Kilbuck census:112092) stays at default 3, never set to 5.
    expect(paData.sizes.get('census:112092|township-board')).toBeUndefined();

    // Unverified Grade-B First Class Townships (including Upper Darby, Abington, Lower Merion, Haverford, Radnor) stay out.
    for (const unverified of [
      'census:174437', // Upper Darby Twp
      'census:174627', // Abington Twp
      'census:133845', // Lower Merion Twp
      'census:174434', // Haverford Twp
      'census:205302', // Radnor Twp
    ]) {
      expect(paData.sizes.get(`${unverified}|township-board`), unverified).toBeUndefined();
      expect(paData.sizes.get(`${unverified}|city-council`), unverified).toBeUndefined();
    }

    // Mount Lebanon (census:133655) and Penn Hills (census:174200) stand on city-council only, never township-board.
    expect(paData.sizes.get('census:133655|township-board')).toBeUndefined();
    expect(paData.sizes.get('census:174200|township-board')).toBeUndefined();
    expect(paData.sizes.get('census:133655|city-council')?.seats).toBe(5);
    expect(paData.sizes.get('census:174200|city-council')).toMatchObject({
      seats: 5,
      mayorInNumber: true,
    });

    // Verified non-7 borough council (New Oxford borough census:187201 -> 5 seats).
    expect(paData.sizes.get('census:187201|city-council')).toMatchObject({
      seats: 5,
      replacesDefault: true,
    });

    // Apply verified sizes to template-default offices and municipality placeholders.
    const applied = applyVerifiedBoardSizes({
      data: paData,
      checkedAt: '2026-12-29T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'pa-cranberry-board',
          slug: 'pa-cranberry-board',
          jurisdiction_key: 'census:174291',
          office_type_id: 'township-board',
          title: 'Cranberry township Board of Supervisors',
          placeholder: false,
          seats: 3,
          body_size: 3,
          seats_up_next: 1,
        }),
        sampleOffice({
          source_key: 'pa-bristol-board',
          slug: 'pa-bristol-board',
          jurisdiction_key: 'census:174278',
          office_type_id: 'township-board',
          title: 'Bristol township Board of Supervisors',
          placeholder: false,
          seats: 3,
          body_size: 3,
          seats_up_next: 1,
        }),
        sampleOffice({
          source_key: 'pa-newoxford-council',
          slug: 'pa-newoxford-council',
          jurisdiction_key: 'census:187201',
          office_type_id: 'city-council',
          title: 'New Oxford borough Council',
          placeholder: false,
          seats: 7,
          body_size: 7,
          seats_up_next: null,
        }),
        sampleOffice({
          source_key: 'pa-mt-lebanon-council',
          slug: 'pa-mt-lebanon-council',
          jurisdiction_key: 'census:133655',
          office_type_id: 'city-council',
          title: 'Mount Lebanon municipality Council',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'pa-penn-hills-council',
          slug: 'pa-penn-hills-council',
          jurisdiction_key: 'census:174200',
          office_type_id: 'city-council',
          title: 'Penn Hills municipality Council',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'pa-penn-hills-mayor',
          slug: 'pa-penn-hills-mayor',
          jurisdiction_key: 'census:174200',
          office_type_id: 'mayor',
          title: 'Penn Hills municipality Mayor',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'pa-cranberry-board',
          jurisdiction_key: 'census:174291',
          office_type_id: 'township-board',
          seats: 3,
        }),
        sampleRef({
          slug: 'pa-bristol-board',
          jurisdiction_key: 'census:174278',
          office_type_id: 'township-board',
          seats: 3,
        }),
        sampleRef({
          slug: 'pa-newoxford-council',
          jurisdiction_key: 'census:187201',
          office_type_id: 'city-council',
          seats: 7,
        }),
        sampleRef({
          slug: 'pa-mt-lebanon-council',
          jurisdiction_key: 'census:133655',
          office_type_id: 'city-council',
          seats: 1,
        }),
        sampleRef({
          slug: 'pa-penn-hills-council',
          jurisdiction_key: 'census:174200',
          office_type_id: 'city-council',
          seats: 1,
        }),
        sampleRef({
          slug: 'pa-penn-hills-mayor',
          jurisdiction_key: 'census:174200',
          office_type_id: 'mayor',
          seats: 1,
        }),
      ],
      officePowers: [],
    });

    expect(applied.sized).toBe(5);
    expect(applied.offices.map((o) => [o.slug, o.seats, o.body_size, o.placeholder])).toEqual([
      ['pa-cranberry-board', 5, 5, false],
      ['pa-bristol-board', 7, 7, false],
      ['pa-newoxford-council', 5, 5, false],
      ['pa-mt-lebanon-council', 5, 5, false],
      ['pa-penn-hills-council', 4, 4, false],
      ['pa-penn-hills-mayor', 1, 1, false],
    ]);
  });

  it('loads California county central committee sizes above 100 and seats exact rosters while rejecting over-capacity lists', async () => {
    const file = await loadVerifiedBoardSizes();
    const ca = verifiedBoardSizesForState(file, 'CA');

    const expected: readonly (readonly [string, number])[] = [
      ['party:CA:06037:democratic', 168],
      ['party:CA:06037:republican', 168],
      ['party:CA:06059:democratic', 54],
      ['party:CA:06059:republican', 54],
      ['party:CA:06073:democratic', 42],
      ['party:CA:06073:republican', 45],
    ];
    for (const [unitKey, seats] of expected) {
      expect(ca.sizes.get(`${unitKey}|party-committee`)?.seats, unitKey).toBe(seats);
    }

    const laDemSlug = 'ca-los-angeles-county-democratic-party-county-central-committee-member';
    const ocDemSlug = 'ca-orange-county-democratic-party-county-central-committee-member';
    const ocRepSlug = 'ca-orange-county-republican-party-county-central-committee-member';

    const applied = applyVerifiedBoardSizes({
      data: ca,
      checkedAt: '2026-12-27T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: laDemSlug,
          slug: laDemSlug,
          jurisdiction_key: 'party:CA:06037:democratic',
          district_key: 'tiger:county:06037',
          office_type_id: 'party-committee',
          title: 'Los Angeles County Democratic Party County Central Committee Member',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: ocDemSlug,
          slug: ocDemSlug,
          jurisdiction_key: 'party:CA:06059:democratic',
          district_key: 'tiger:county:06059',
          office_type_id: 'party-committee',
          title: 'Orange County Democratic Party County Central Committee Member',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: ocRepSlug,
          slug: ocRepSlug,
          jurisdiction_key: 'party:CA:06059:republican',
          district_key: 'tiger:county:06059',
          office_type_id: 'party-committee',
          title: 'Orange County Republican Party County Central Committee Member',
          placeholder: true,
          seats: 1,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: laDemSlug,
          identity: 'party:CA:06037:democratic|county-central-committee|tiger:county:06037',
          template_key: 'county-central-committee',
          office_type_id: 'party-committee',
          jurisdiction_key: 'party:CA:06037:democratic',
          jurisdiction_kind: 'party',
          district_key: 'tiger:county:06037',
          county_geoid: '06037',
          party: 'democratic',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: ocDemSlug,
          identity: 'party:CA:06059:democratic|county-central-committee|tiger:county:06059',
          template_key: 'county-central-committee',
          office_type_id: 'party-committee',
          jurisdiction_key: 'party:CA:06059:democratic',
          jurisdiction_kind: 'party',
          district_key: 'tiger:county:06059',
          county_geoid: '06059',
          party: 'democratic',
          seats: 1,
          body_size: null,
        }),
        sampleRef({
          slug: ocRepSlug,
          identity: 'party:CA:06059:republican|county-central-committee|tiger:county:06059',
          template_key: 'county-central-committee',
          office_type_id: 'party-committee',
          jurisdiction_key: 'party:CA:06059:republican',
          jurisdiction_kind: 'party',
          district_key: 'tiger:county:06059',
          county_geoid: '06059',
          party: 'republican',
          seats: 1,
          body_size: null,
        }),
      ],
      officePowers: [],
    });

    expect(applied.sized).toBe(3);
    expect(applied.offices.map((o) => [o.slug, o.placeholder, o.seats, o.body_size])).toEqual([
      [laDemSlug, false, 168, 168],
      [ocDemSlug, false, 54, 54],
      [ocRepSlug, false, 54, 54],
    ]);

    const makeHoldings = (officeKey: string, directory: string, count: number): RosterHolding[] =>
      Array.from({ length: count }, (_, i) => ({
        kind: 'directory',
        directory,
        officeKey,
        name: `Member${String(i + 1)} Sample${String(i + 1)}`,
        first: `Member${String(i + 1)}`,
        middle: null,
        last: `Sample${String(i + 1)}`,
        suffix: null,
        seatLabel: `Assembly District ${String(59 + (i % 9))}`,
        since: null,
        termEnd: null,
        website: null,
        proof: {
          source_url: 'https://ocgop.org/leadership/',
          quote: `Member${String(i + 1)} Sample${String(i + 1)}`,
          confidence: 'medium',
          checked_at: '2026-12-27T00:00:00.000Z',
        },
        sinceProof: null,
        termEndProof: null,
      }));

    // 166 LA Democrats fit inside 168; 54 OC Democrats fit inside 54; 55 OC Republicans exceed 54 -> 0 seated.
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [
        ...makeHoldings(laDemSlug, 'ca-los-angeles-democratic-central-committee', 166),
        ...makeHoldings(ocDemSlug, 'ca-orange-democratic-central-committee', 54),
        ...makeHoldings(ocRepSlug, 'ca-orange-republican-central-committee', 55),
      ],
      seats: new Map([
        [laDemSlug, 168],
        [ocDemSlug, 54],
        [ocRepSlug, 54],
      ]),
      derived: [],
    });

    expect(merged.officeholders.filter((h) => h.office_key === laDemSlug)).toHaveLength(166);
    expect(merged.officeholders.filter((h) => h.office_key === ocDemSlug)).toHaveLength(54);
    expect(merged.officeholders.filter((h) => h.office_key === ocRepSlug)).toHaveLength(0);
  });

  it('loads Pokegama Township and Fredenberg Township five-seat supervisor boards from data/board-size-rules/mn-iron-range-townships.yaml', async () => {
    const file = await loadVerifiedBoardSizes();
    const pokegama = file.sizes.find(
      (r) =>
        r.state === 'MN' && r.unit_key === 'census:129022' && r.office_type_id === 'township-board',
    );
    expect(pokegama).toMatchObject({
      seats: 5,
      basis: 'official_source',
      arrangement: 'at_large',
      grade: 'A',
      replaces_default: true,
    });
    expect(file.sources[pokegama?.source ?? -1]?.url).toBe(
      'https://pokegamatownship.gov/contact-us',
    );

    const fredenberg = file.sizes.find(
      (r) =>
        r.state === 'MN' && r.unit_key === 'census:168387' && r.office_type_id === 'township-board',
    );
    expect(fredenberg).toMatchObject({
      seats: 5,
      basis: 'official_source',
      arrangement: 'at_large',
      grade: 'A',
      replaces_default: true,
    });
    expect(file.sources[fredenberg?.source ?? -1]?.url).toBe('https://fredenberg.org/board/');
  });

  it('loads midsize city board-size corrections and board-chosen mayor removals without duplicates', async () => {
    const file = await loadVerifiedBoardSizes();

    const tx = verifiedBoardSizesForState(file, 'TX');
    expect(tx.sizes.get('census:176259|city-council')?.seats).toBe(7); // Paris
    expect(tx.sizes.get('census:135084|city-council')?.seats).toBe(7); // Belton
    expect(tx.sizes.get('census:209627|city-council')?.seats).toBe(6); // Hurst
    expect(tx.sizes.get('census:176377|city-council')?.seats).toBe(6); // Mansfield
    expect(tx.sizes.get('census:212234|city-council')?.seats).toBe(6); // Richardson
    expect(tx.sizes.get('census:205455|city-council')?.seats).toBe(8); // Pasadena
    expect(tx.sizes.get('census:176142|city-council')?.seats).toBe(7); // League City
    expect(tx.removals.get('census:176259|mayor')?.reason).toBe('chosen_by_the_board');
    expect(tx.removals.get('census:135084|mayor')?.reason).toBe('chosen_by_the_board');

    const ok = verifiedBoardSizesForState(file, 'OK');
    expect(ok.sizes.get('census:173525|city-council')?.seats).toBe(4); // Edmond
    expect(ok.sizes.get('census:111309|city-council')?.seats).toBe(6); // Moore
    expect(ok.sizes.get('census:194958|city-council')?.seats).toBe(6); // Midwest City
    expect(ok.sizes.get('census:209157|city-council')?.seats).toBe(6); // Enid
    expect(ok.sizes.get('census:193934|city-council')?.seats).toBe(5); // Yukon
    expect(ok.sizes.get('census:173511|city-council')?.seats).toBe(8); // Muskogee

    const ny = verifiedBoardSizesForState(file, 'NY');
    expect(ny.sizes.get('census:194800|city-council')?.seats).toBe(9); // Utica
    expect(ny.sizes.get('census:212227|city-council')?.seats).toBe(4); // Saratoga Springs

    const md = verifiedBoardSizesForState(file, 'MD');
    expect(md.sizes.get('census:166390|city-council')?.seats).toBe(7); // Frederick
    expect(md.sizes.get('census:166390|city-council')?.replacesDefault).toBe(true);

    const tn = verifiedBoardSizesForState(file, 'TN');
    expect(tn.sizes.get('census:175828|city-council')?.seats).toBe(6); // Kingsport
    expect(tn.sizes.get('census:175759|city-council')?.seats).toBe(6); // Morristown

    const wa = verifiedBoardSizesForState(file, 'WA');
    for (const uk of ['census:176902', 'census:205600', 'census:136102', 'census:209730']) {
      expect(wa.sizes.get(`${uk}|city-council`)?.seats, uk).toBe(7);
    }

    const wi = verifiedBoardSizesForState(file, 'WI');
    for (const uk of ['census:177137', 'census:177141', 'census:177224', 'census:194229']) {
      expect(wi.removals.get(`${uk}|mayor`)?.reason, uk).toBe('chosen_by_the_board');
    }

    const ne = verifiedBoardSizesForState(file, 'NE');
    expect(ne.removals.get('census:186394|mayor')?.reason).toBe('chosen_by_the_board');
    expect(ne.sizes.get('census:169656|city-council')?.seats).toBe(8); // Norfolk
  });

  it('loads 152 verified Texas county constable sizes (590 places) and graduates only constable offices', async () => {
    const file = await loadVerifiedBoardSizes();
    const txConstables = file.sizes.filter(
      (r) =>
        r.state === 'TX' &&
        r.office_type_id === 'county-row-other' &&
        r.template_key === 'constable',
    );
    expect(txConstables).toHaveLength(152);
    expect(txConstables.reduce((sum, r) => sum + r.seats, 0)).toBe(590);

    // Spot-check key counties including skipped-number counties and Chambers (keeps 5).
    const seatsByUnit = new Map(txConstables.map((r) => [r.unit_key, r.seats]));
    expect(seatsByUnit.get('census:175861')).toBe(5); // Chambers (Precincts 1, 2, 4, 5, 6)
    expect(seatsByUnit.get('census:194949')).toBe(5); // Matagorda (Precincts 1, 2, 3, 4, 6)
    expect(seatsByUnit.get('census:175873')).toBe(1); // Delta (Precinct 5 only)
    expect(seatsByUnit.get('census:175884')).toBe(4); // Galveston (Precincts 1-4)
    expect(seatsByUnit.get('census:175897')).toBe(2); // Hopkins (Precincts 1-2)
    expect(seatsByUnit.get('census:135052')).toBe(6); // Jefferson (Precincts 1, 2, 4, 6, 7, 8)
    // Abolished and held counties are absent.
    expect(seatsByUnit.has('census:209533')).toBe(false); // Franklin (held)

    // Existing TX constable reader parses skipped-number precinct labels into `Precinct N`.
    for (const [agency, expectedCounty, expectedSeat] of [
      ['MATAGORDA CO CONST PCT 6', 'Matagorda County', 'Precinct 6'],
      ['DELTA CO CONST PCT 5', 'Delta County', 'Precinct 5'],
      ['CHAMBERS CO CONST PCT 4', 'Chambers County', 'Precinct 4'],
      ['JEFFERSON CO CONST PCT 8', 'Jefferson County', 'Precinct 8'],
    ] as const) {
      expect(parseTxConstableAgency(agency)).toEqual({
        county: expectedCounty,
        seat: expectedSeat,
      });
    }

    // Applying Texas sizes graduates `constable` without touching `district-clerk` or `county-surveyor`.
    const txData = verifiedBoardSizesForState(file, 'TX');
    const out = applyVerifiedBoardSizes({
      data: txData,
      checkedAt: '2026-12-26T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'tx-matagorda-constable',
          slug: 'tx-matagorda-constable',
          jurisdiction_key: 'census:194949',
          district_key: 'tiger:county:48321',
          office_type_id: 'county-row-other',
          title: 'Matagorda County Constable',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
        sampleOffice({
          source_key: 'tx-matagorda-district-clerk',
          slug: 'tx-matagorda-district-clerk',
          jurisdiction_key: 'census:194949',
          district_key: 'tiger:county:48321',
          office_type_id: 'county-row-other',
          title: 'Matagorda County District Clerk',
          placeholder: false,
          seats: 1,
          body_size: 1,
        }),
        sampleOffice({
          source_key: 'tx-franklin-constable',
          slug: 'tx-franklin-constable',
          jurisdiction_key: 'census:209533',
          district_key: 'tiger:county:48159',
          office_type_id: 'county-row-other',
          title: 'Franklin County Constable',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'tx-matagorda-constable',
          template_key: 'constable',
          jurisdiction_key: 'census:194949',
          jurisdiction_kind: 'county',
          district_key: 'tiger:county:48321',
          county_geoid: '48321',
          office_type_id: 'county-row-other',
          seats: 1,
        }),
        sampleRef({
          slug: 'tx-matagorda-district-clerk',
          template_key: 'district-clerk',
          jurisdiction_key: 'census:194949',
          jurisdiction_kind: 'county',
          district_key: 'tiger:county:48321',
          county_geoid: '48321',
          office_type_id: 'county-row-other',
          seats: 1,
          body_size: 1,
        }),
        sampleRef({
          slug: 'tx-franklin-constable',
          template_key: 'constable',
          jurisdiction_key: 'census:209533',
          jurisdiction_kind: 'county',
          district_key: 'tiger:county:48159',
          county_geoid: '48159',
          office_type_id: 'county-row-other',
          seats: 1,
        }),
      ],
      officePowers: [],
    });
    expect(out.sized).toBe(1);
    expect(out.offices.map((o) => [o.slug, o.seats, o.body_size, o.seat_count_known])).toEqual([
      ['tx-matagorda-constable', 5, 5, undefined],
      ['tx-matagorda-district-clerk', 1, 1, undefined],
      ['tx-franklin-constable', 1, null, false],
    ]);
  });

  it('supports source_url and seat_plan_source_url on board-size rows without shifting proof links across merges', async () => {
    const baseRow = {
      state: 'TX',
      unit_key: 'census:999001',
      office_type_id: 'city-council',
      seats: 7,
      basis: 'official_source' as const,
    };
    // Must provide exactly one of source or source_url.
    expect(VerifiedBoardSizeRowSchema.safeParse(baseRow).success).toBe(false);
    expect(
      VerifiedBoardSizeRowSchema.safeParse({
        ...baseRow,
        source: 0,
        source_url: 'https://www.tcole.texas.gov/document/example.xlsx',
      }).success,
    ).toBe(false);
    expect(
      VerifiedBoardSizeRowSchema.safeParse({
        ...baseRow,
        source_url: 'https://www.tcole.texas.gov/document/example.xlsx',
      }).success,
    ).toBe(true);

    const dir = await mkdtemp(join(tmpdir(), 'board-size-source-url-'));
    try {
      await mkdir(join(dir, 'data', 'board-size-rules'), { recursive: true });
      await writeFile(
        join(dir, 'data', 'verified-board-sizes.yaml'),
        [
          'schema_version: 1',
          'sources:',
          '  - url: https://www.pasadenatx.gov/city-council',
          '    quote: Pasadena elects eight council members.',
          '  - url: https://www.tcole.texas.gov/document/constables.xlsx',
          '    quote: Statewide constable precinct roster.',
          'sizes:',
          '  - state: TX',
          '    unit_key: census:999001',
          '    office_type_id: city-council',
          '    seats: 8',
          '    basis: official_source',
          '    source: 0',
          '  - state: TX',
          '    unit_key: census:999002',
          '    office_type_id: county-row-other',
          '    seats: 4',
          '    basis: official_source',
          '    source_url: https://www.tcole.texas.gov/document/constables.xlsx',
          'removals: []',
          '',
        ].join('\n'),
        'utf8',
      );
      await writeFile(
        join(dir, 'data', 'board-size-rules', 'branch-a.yaml'),
        [
          'schema_version: 1',
          'sources: []',
          'sizes:',
          '  - state: PA',
          '    unit_key: census:999003',
          '    office_type_id: township-board',
          '    seats: 9',
          '    basis: official_source',
          '    source_url: https://apps.dced.pa.gov/MunicipalOfficials/example',
          '    quote: Nine commissioners by ward.',
          '    seat_plan_source_url: https://www.alleghenycounty.pa.gov/elections/example',
          '    seat_plan_quote: Staggered 4-year terms.',
          '    groups:',
          '      - seats: 5',
          '        every: 4',
          '        first: 2025',
          '      - seats: 4',
          '        every: 4',
          '        first: 2027',
          'removals: []',
          '',
        ].join('\n'),
        'utf8',
      );
      const loaded = await loadVerifiedBoardSizes(dir);
      const tx = verifiedBoardSizesForState(loaded, 'TX');
      expect(tx.sizes.get('census:999002|county-row-other')).toMatchObject({
        seats: 4,
        sourceUrl: 'https://www.tcole.texas.gov/document/constables.xlsx',
        quote: 'Statewide constable precinct roster.',
      });
      const pa = verifiedBoardSizesForState(loaded, 'PA');
      expect(pa.sizes.get('census:999003|township-board')).toMatchObject({
        seats: 9,
        sourceUrl: 'https://apps.dced.pa.gov/MunicipalOfficials/example',
        quote: 'Nine commissioners by ward.',
        seatPlanSourceUrl: 'https://www.alleghenycounty.pa.gov/elections/example',
        seatPlanQuote: 'Staggered 4-year terms.',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces that every board-size row state agrees with its proof source state (or cites a national source)', async () => {
    const [file, sourcesList] = await Promise.all([loadVerifiedBoardSizes(), loadSources()]);
    const hostStates = new Map<string, Set<string>>();
    for (const src of sourcesList) {
      const hosts = new Set<string>(src.hosts ?? []);
      if (typeof src.url === 'string') {
        try {
          hosts.add(new URL(src.url).hostname);
        } catch {
          // ignore malformed URLs
        }
      }
      if (src.state !== undefined) {
        for (const host of hosts) {
          const lower = host.toLowerCase();
          const set = hostStates.get(lower) ?? new Set<string>();
          set.add(src.state);
          hostStates.set(lower, set);
        }
      }
    }
    const singleStateHostMap = new Map<string, string>();
    for (const [host, states] of hostStates) {
      const nonNational = [...states].filter((s) => s !== 'US');
      if (nonNational.length === 1 && !states.has('US') && nonNational[0] !== undefined) {
        singleStateHostMap.set(host, nonNational[0]);
      }
    }

    expect(findBoardSizeSourceStateMismatches(file, singleStateHostMap)).toEqual([]);

    // National/federal hosts are always allowed for any state.
    expect(inferBoardSizeSourceState('https://www2.census.gov/example.zip')).toBe('US');
    expect(inferBoardSizeSourceState('https://nces.ed.gov/ccd/example')).toBe('US');
    expect(inferBoardSizeSourceState('https://ce.naco.org/?dset=Government%20Structure')).toBe(
      'US',
    );

    // Cross-state domain mismatch (TX row citing CA state source) is caught.
    const crossStateDomain = findBoardSizeSourceStateMismatches(
      {
        schema_version: 1,
        sources: [{ url: 'https://elections.cdn.sos.ca.gov/example.pdf' }],
        sizes: [
          {
            state: 'TX',
            unit_key: 'census:999010',
            office_type_id: 'county-row-other',
            seats: 4,
            basis: 'official_source',
            source: 0,
          },
        ],
        removals: [],
      },
      singleStateHostMap,
    );
    expect(crossStateDomain).toHaveLength(1);
    expect(crossStateDomain[0]).toMatchObject({
      kind: 'domain_state_mismatch',
      state: 'TX',
      sourceState: 'CA',
    });

    // Index-shift corruption where a TX row and a CA row both point to the same local city URL is caught.
    const sharedLocalUrl = findBoardSizeSourceStateMismatches(
      {
        schema_version: 1,
        sources: [{ url: 'https://www.cityofexample.org/council' }],
        sizes: [
          {
            state: 'CA',
            unit_key: 'census:999011',
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
          },
          {
            state: 'TX',
            unit_key: 'census:999012',
            office_type_id: 'county-row-other',
            seats: 4,
            basis: 'official_source',
            source: 0,
          },
        ],
        removals: [],
      },
      singleStateHostMap,
    );
    expect(sharedLocalUrl).toHaveLength(1);
    expect(sharedLocalUrl[0]).toMatchObject({
      kind: 'shared_non_national_url',
      sourceState: 'CA,TX',
    });
  });

  it('carries the template term_years onto graduated placeholder offices and lets size-row term_years win when it differs', () => {
    const utCouncilSlug = 'ut-west-jordan-city-council';
    const utSchoolSlug = 'ut-davis-school-district-board-of-education';
    const overrideTermSlug = 'ut-vineyard-city-council';
    const template = {
      state: 'UT',
      schema_version: 1,
      checked_at: '2026-12-20T00:00:00.000Z',
      grounded: {
        'government_types.0.offices.0.term_years': {
          grounded: true,
          reason: 'grounded',
          checked_at: '2026-12-20T00:00:00.000Z',
          text_sha256: 'a'.repeat(64),
        },
        'government_types.1.offices.0.term_years': {
          grounded: true,
          reason: 'grounded',
          checked_at: '2026-12-20T00:00:00.000Z',
          text_sha256: 'b'.repeat(64),
        },
      },
      template: {
        schema_version: 1,
        state: 'UT',
        government_types: [
          {
            key: 'municipality',
            kind: 'city',
            offices: [
              {
                key: 'city-council',
                office_type: 'city-council',
                term_years: {
                  value: 4,
                  source_url:
                    'https://le.utah.gov/xcode/Title10/Chapter3/C10-3-S201_1800010118000101.html',
                  quote:
                    'The officers elected shall continue in the office to which they were elected for four years',
                  citation: 'Utah Code 10-3-201(1)',
                },
              },
            ],
          },
          {
            key: 'school-district',
            kind: 'school_district',
            offices: [
              {
                key: 'local-board-of-education',
                office_type: 'school-board',
                term_years: {
                  value: 4,
                  source_url:
                    'https://le.utah.gov/xcode/Title20A/Chapter14/C20A-14-S203_2025121120260208.html',
                  quote:
                    'The term of office for an individual elected to a local board of education is four years',
                  citation: 'Utah Code 20A-14-203(2)(a)',
                },
              },
            ],
          },
        ],
        special_districts: [],
        statewide: [],
        party_committee: { offices: [] },
      },
    } as unknown as Parameters<typeof applyVerifiedBoardSizes>[0]['template'];

    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          { url: 'https://electionresults.utah.gov/cdn/results/Utah/export-general11042025.json' },
        ],
        sizes: [
          {
            state: 'UT',
            unit_key: 'census:490101',
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
          },
          {
            state: 'UT',
            unit_key: 'census:490200',
            office_type_id: 'school-board',
            seats: 7,
            basis: 'official_source',
            source: 0,
          },
          {
            state: 'UT',
            unit_key: 'census:490105',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'official_source',
            source: 0,
            term_years: 2,
          },
        ],
        removals: [],
      },
      'UT',
    );

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-29T00:00:00.000Z',
      template,
      offices: [
        sampleOffice({
          slug: utCouncilSlug,
          jurisdiction_key: 'census:490101',
          office_type_id: 'city-council',
          placeholder: true,
          seats: 1,
          body_size: null,
          term_years: null,
        }),
        sampleOffice({
          slug: utSchoolSlug,
          jurisdiction_key: 'census:490200',
          office_type_id: 'school-board',
          placeholder: true,
          seats: 1,
          body_size: null,
          term_years: null,
        }),
        sampleOffice({
          slug: overrideTermSlug,
          jurisdiction_key: 'census:490105',
          office_type_id: 'city-council',
          placeholder: true,
          seats: 1,
          body_size: null,
          term_years: null,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: utCouncilSlug,
          template_key: 'city-council',
          jurisdiction_key: 'census:490101',
          office_type_id: 'city-council',
          seats: 1,
          body_size: null,
          term_years: null,
        }),
        sampleRef({
          slug: utSchoolSlug,
          template_key: 'local-board-of-education',
          jurisdiction_key: 'census:490200',
          office_type_id: 'school-board',
          seats: 1,
          body_size: null,
          term_years: null,
        }),
        sampleRef({
          slug: overrideTermSlug,
          template_key: 'city-council',
          jurisdiction_key: 'census:490105',
          office_type_id: 'city-council',
          seats: 1,
          body_size: null,
          term_years: null,
        }),
      ],
      officePowers: [],
    });

    const council = out.offices.find((o) => o.slug === utCouncilSlug);
    const school = out.offices.find((o) => o.slug === utSchoolSlug);
    const override = out.offices.find((o) => o.slug === overrideTermSlug);
    expect(council?.term_years).toBe(4);
    expect(council?.field_meta['term_years']?.rule_citation).toBe('Utah Code 10-3-201(1)');
    expect(out.officeRefs.find((r) => r.slug === utCouncilSlug)?.term_years).toBe(4);
    expect(school?.term_years).toBe(4);
    expect(school?.field_meta['term_years']?.rule_citation).toBe('Utah Code 20A-14-203(2)(a)');
    expect(out.officeRefs.find((r) => r.slug === utSchoolSlug)?.term_years).toBe(4);
    // Size-row term_years overrides the template's 4-year term.
    expect(override?.term_years).toBe(2);
    expect(out.officeRefs.find((r) => r.slug === overrideTermSlug)?.term_years).toBe(2);
  });

  it('overrides the 3-seat default to 5 seats for the 7 five-seat Wisconsin towns', async () => {
    const file = await loadVerifiedBoardSizes();
    const wi = verifiedBoardSizesForState(file, 'WI');
    const fiveSeatTowns = [
      'census:115185',
      'census:177677',
      'census:177680',
      'census:177735',
      'census:209865',
      'census:209867',
      'census:209912',
    ];
    for (const unitKey of fiveSeatTowns) {
      const entry = wi.sizes.get(`${unitKey}|township-board`);
      expect(entry?.seats, unitKey).toBe(5);
      expect(entry?.replacesDefault, unitKey).toBe(true);
    }

    const harmony = sampleOffice({
      source_key: 'wi-harmony-town-board',
      slug: 'wi-harmony-town-board',
      jurisdiction_key: 'census:209912',
      district_key: 'tiger:cousub:5510532750',
      office_type_id: 'township-board',
      title: 'Harmony town Board Supervisor',
      placeholder: false,
      seats: 3,
      body_size: 3,
    });
    const harmonyRef = sampleRef({
      slug: harmony.slug,
      identity: `${harmony.jurisdiction_key}|wi-muni-town-board|${harmony.district_key}`,
      jurisdiction_key: harmony.jurisdiction_key,
      jurisdiction_kind: 'township',
      office_type_id: 'township-board',
      district_key: harmony.district_key,
      county_geoid: '55105',
      template_key: 'wi-muni-town-board',
      seats: 3,
      body_size: 3,
      term_years: 2,
      schedule: 'wi_muni_town',
    });
    const out = applyVerifiedBoardSizes({
      data: wi,
      checkedAt: '2026-12-28T12:00:00.000Z',
      offices: [harmony],
      officeRefs: [harmonyRef],
      officePowers: [],
    });
    expect(out.sized).toBe(1);
    expect(out.offices[0]?.seats).toBe(5);
    expect(out.offices[0]?.body_size).toBe(5);
    expect(out.officeRefs[0]?.seats).toBe(5);
  });

  it('keeps an office unchanged and increments skippedInvalid instead of throwing when schema validation fails', () => {
    const data = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/charter' }],
        sizes: [
          {
            state: 'AL',
            unit_key: 'census:010001',
            office_type_id: 'city-council',
            seats: 5,
            basis: 'official_source',
            source: 0,
            grade: 'A',
          },
          {
            state: 'AL',
            unit_key: 'census:010002',
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            grade: 'A',
          },
        ],
        removals: [],
      },
      'AL',
    );
    const badOffice = {
      ...sampleOffice({
        source_key: 'al-bad-city-council',
        slug: 'al-bad-city-council',
        jurisdiction_key: 'census:010001',
        office_type_id: 'city-council',
        placeholder: true,
      }),
      // Invalid title forces BOfficeSchema.safeParse failure when attempting to graduate.
      title: '',
    };
    const goodOffice = sampleOffice({
      source_key: 'al-good-city-council',
      slug: 'al-good-city-council',
      jurisdiction_key: 'census:010002',
      office_type_id: 'city-council',
      placeholder: true,
    });

    const out = applyVerifiedBoardSizes({
      data,
      checkedAt: '2026-12-25T00:00:00.000Z',
      offices: [badOffice, goodOffice],
      officeRefs: [
        sampleRef({
          slug: badOffice.slug,
          jurisdiction_key: badOffice.jurisdiction_key,
          office_type_id: 'city-council',
        }),
        sampleRef({
          slug: goodOffice.slug,
          jurisdiction_key: goodOffice.jurisdiction_key,
          office_type_id: 'city-council',
        }),
      ],
      officePowers: [],
    });

    expect(out.skippedInvalid).toBe(1);
    expect(out.sized).toBe(1);
    expect(out.offices.find((o) => o.slug === badOffice.slug)).toEqual(badOffice);
    expect(out.offices.find((o) => o.slug === goodOffice.slug)).toMatchObject({
      placeholder: false,
      seats: 7,
      body_size: 7,
    });
  });

  it('loads supplementary Indiana school/council and Kentucky city-council board sizes', async () => {
    const file = await loadVerifiedBoardSizes();
    const inData = verifiedBoardSizesForState(file, 'IN');
    const kyData = verifiedBoardSizesForState(file, 'KY');
    expect(inData.sizes.get('census:116443|school-board')?.seats).toBe(5);
    expect(inData.sizes.get('census:179299|school-board')?.seats).toBe(7);
    expect(inData.sizes.get('census:163616|city-council')?.seats).toBe(5);
    expect(kyData.sizes.get('census:105367|city-council')?.seats).toBe(12);
    expect(kyData.sizes.get('census:127573|city-council')?.seats).toBe(9);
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
    expect(utSchoolRows.length).toBeGreaterThanOrEqual(37);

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

    expect(out.sized).toBe(utSchoolRows.length);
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

  it('models City of Eau Claire, WI (census:177137) as an 11-seat council-manager council with no elected mayor', async () => {
    const file = await loadVerifiedBoardSizes();
    const eauClaire = file.sizes.find(
      (r) =>
        r.state === 'WI' && r.unit_key === 'census:177137' && r.office_type_id === 'city-council',
    );
    expect(eauClaire).toMatchObject({
      state: 'WI',
      unit_key: 'census:177137',
      office_type_id: 'city-council',
      seats: 11,
      arrangement: 'mixed',
      term_years: 3,
      replaces_default: true,
    });
    const source = eauClaire !== undefined ? file.sources[eauClaire.source] : undefined;
    expect(source?.url).toBe('https://eauclairewi.granicus.com/ViewPublisher.php?view_id=1');
    const planSource =
      eauClaire?.seat_plan_source !== undefined
        ? file.sources[eauClaire.seat_plan_source]
        : undefined;
    expect(planSource?.url).toBe(
      'https://cms2.revize.com/revize/eauclairecountywi/Documents/Departments/Elected%20Offices/County%20Clerk/Elections/Election%20Results/EauClaireFinalCanvasCertifcation04012025.pdf',
    );

    const wiData = verifiedBoardSizesForState(file, 'WI');
    const applied = applyVerifiedBoardSizes({
      data: wiData,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [
        sampleOffice({
          source_key: 'wi-eau-claire-city-common-council',
          slug: 'wi-eau-claire-city-common-council',
          jurisdiction_key: 'census:177137',
          office_type_id: 'city-council',
          title: 'Eau Claire city Common Council',
          placeholder: false,
          seat_count_known: false,
          seats: 1,
          body_size: null,
          term_years: 2,
          partisan: false,
        }),
      ],
      officeRefs: [
        sampleRef({
          slug: 'wi-eau-claire-city-common-council',
          identity: 'census:177137|wi-muni-city-alderpersons|tiger:place:5522300',
          template_key: 'wi-muni-city-alderpersons',
          jurisdiction_key: 'census:177137',
          jurisdiction_kind: 'city',
          office_type_id: 'city-council',
          partisan: false,
          term_years: 2,
        }),
      ],
      officePowers: [],
    });
    expect(applied.sized).toBe(1);
    expect(applied.offices[0]?.seats).toBe(11);
    expect(applied.offices[0]?.body_size).toBe(11);
    expect(applied.offices[0]?.term_years).toBe(3);

    const wiTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(join(repoRoot(), 'data', 'templates', 'wi')), 'wi'),
    );
    const mayorOffice = wiTemplate.government_types
      .flatMap((gt) => gt.offices)
      .find((o) => o.key === 'wi-muni-city-mayor');
    expect(mayorOffice?.applies_to?.exclude_unit_keys).toContain('census:177137');
  });
});

describe('arrangement district bridge and four-way district-line coverage breakdown', () => {
  it('bridges arrangement district to by_district and respects the Oklahoma municipal residency-ward caveat', () => {
    expect(normalizeBoardArrangement('district')).toBe('by_district');
    expect(normalizeBoardArrangement('at_large')).toBe('at_large');
    expect(normalizeBoardArrangement('mixed')).toBe('mixed');
    expect(normalizeBoardArrangement(undefined)).toBeNull();

    const okWholeUnit = new Set(['census:991101|city-council']);
    expect(
      isOklahomaMunicipalResidencyWard({
        state: 'OK',
        officeTypeId: 'city-council',
        unitKey: 'census:991101',
        wholeUnitVoters: okWholeUnit,
      }),
    ).toBe(true);
    expect(
      normalizeBoardArrangement('district', {
        state: 'OK',
        officeTypeId: 'city-council',
        unitKey: 'census:991101',
        wholeUnitVoters: okWholeUnit,
      }),
    ).toBe('at_large');
    expect(
      normalizeBoardArrangement('district', {
        state: 'OK',
        officeTypeId: 'city-council',
        unitKey: 'census:991102',
        wholeUnitVoters: okWholeUnit,
      }),
    ).toBe('by_district');
  });

  it('wires arrangement onto already-sized and graduated boards without breaking seat_count_known and computes the 4-way coverage breakdown', () => {
    const file = {
      schema_version: 1 as const,
      sources: [
        { url: 'https://www.zz-state.example.test/boards', quote: 'Official board sizes.' },
      ],
      sizes: [
        {
          state: 'ZZ',
          unit_key: 'census:990001',
          office_type_id: 'county-commission',
          seats: 5,
          basis: 'official_source' as const,
          source: 0,
          arrangement: 'district' as const,
        },
        {
          state: 'ZZ',
          unit_key: 'census:990002',
          office_type_id: 'school-board',
          seats: 7,
          basis: 'official_source' as const,
          source: 0,
          arrangement: 'at_large' as const,
        },
        {
          state: 'ZZ',
          unit_key: 'census:990003',
          office_type_id: 'city-council',
          seats: 3,
          basis: 'official_source' as const,
          source: 0,
          arrangement: 'district' as const,
        },
      ],
      removals: [],
    };
    const stateData = verifiedBoardSizesForState(file, 'ZZ');

    const offices = [
      // Already-sized whole-body county commission marked arrangement: district -> flagged for line search.
      sampleOffice({
        source_key: 'zz-sample-county-commission',
        slug: 'zz-sample-county-commission',
        jurisdiction_key: 'census:990001',
        district_key: 'tiger:county:99001',
        office_type_id: 'county-commission',
        placeholder: false,
        seats: 5,
        body_size: 5,
      }),
      // Graduated school board marked at_large -> provenAtLarge.
      sampleOffice({
        source_key: 'zz-sample-school-board',
        slug: 'zz-sample-school-board',
        jurisdiction_key: 'census:990002',
        district_key: 'tiger:unsd:9900002',
        office_type_id: 'school-board',
        placeholder: true,
        seat_count_known: false,
        seats: 1,
        body_size: null,
      }),
      // City council seat already on an exact ward GIS line -> seatsWithLine.
      sampleOffice({
        source_key: 'zz-sample-city-council-ward-1',
        slug: 'zz-sample-city-council-ward-1',
        jurisdiction_key: 'census:990003',
        district_key: 'ward:9900003:ward-1',
        office_type_id: 'city-council',
        placeholder: false,
        seats: 3,
        body_size: 3,
      }),
      // Multi-seat board with unknown arrangement and seat_count_known: false preserved.
      sampleOffice({
        source_key: 'zz-unknown-town-board',
        slug: 'zz-unknown-town-board',
        jurisdiction_key: 'census:990004',
        district_key: 'tiger:cousub:9900100004',
        office_type_id: 'township-board',
        placeholder: false,
        seat_count_known: false,
        seats: 4,
        body_size: 4,
      }),
    ];

    const refs = [
      sampleRef({
        slug: 'zz-sample-county-commission',
        jurisdiction_key: 'census:990001',
        district_key: 'tiger:county:99001',
        office_type_id: 'county-commission',
        seats: 5,
        body_size: 5,
      }),
      sampleRef({
        slug: 'zz-sample-school-board',
        jurisdiction_key: 'census:990002',
        district_key: 'tiger:unsd:9900002',
        office_type_id: 'school-board',
        seat_count_known: false,
        seats: 1,
        body_size: null,
      }),
      sampleRef({
        slug: 'zz-sample-city-council-ward-1',
        jurisdiction_key: 'census:990003',
        district_key: 'ward:9900003:ward-1',
        office_type_id: 'city-council',
        seats: 3,
        body_size: 3,
      }),
      sampleRef({
        slug: 'zz-unknown-town-board',
        jurisdiction_key: 'census:990004',
        district_key: 'tiger:cousub:9900100004',
        office_type_id: 'township-board',
        seat_count_known: false,
        seats: 4,
        body_size: 4,
      }),
    ];

    const applied = applyVerifiedBoardSizes({
      data: stateData,
      offices,
      officeRefs: refs,
      officePowers: [],
      checkedAt: '2026-12-30T00:00:00.000Z',
    });

    expect(applied.sized).toBe(1);
    expect(applied.arrangementWired).toBe(3);
    const countyRef = applied.officeRefs.find((r) => r.slug === 'zz-sample-county-commission');
    expect(countyRef?.seat_arrangement).toBe('by_district');
    expect(countyRef?.needs_boundary_search).toBe(true);
    expect(countyRef?.district_line_note).toBe(BY_DISTRICT_NO_LINE_NOTE);

    // seat_count_known cleared on graduated BOffice, preserved on officeRef when no stagger groups
    // are provided (protecting next-vote derivation), and untouched on unrelated unknown board.
    expect(
      applied.offices.find((o) => o.slug === 'zz-sample-school-board')?.seat_count_known,
    ).toBeUndefined();
    expect(
      applied.officeRefs.find((r) => r.slug === 'zz-sample-school-board')?.seat_count_known,
    ).toBe(false);
    expect(
      applied.officeRefs.find((r) => r.slug === 'zz-unknown-town-board')?.seat_count_known,
    ).toBe(false);

    const coverage = computeDistrictLineCoverage({
      state: 'ZZ',
      offices: applied.offices,
      officeRefs: applied.officeRefs,
    });
    expect(coverage.totalSeats).toBe(19);
    expect(coverage.seatsWithLine).toBe(3);
    expect(coverage.provenAtLarge).toBe(7);
    expect(coverage.byDistrictWithoutLine).toBe(5);
    expect(coverage.arrangementUnknown).toBe(4);
    expect(
      coverage.seatsWithLine +
        coverage.provenAtLarge +
        coverage.byDistrictWithoutLine +
        coverage.arrangementUnknown,
    ).toBe(coverage.totalSeats);
    expect(coverage.boundarySearchBoards).toEqual([
      {
        state: 'ZZ',
        unitKey: 'census:990001',
        officeSlug: 'zz-sample-county-commission',
        officeTypeId: 'county-commission',
        seats: 5,
        arrangement: 'by_district',
        note: BY_DISTRICT_NO_LINE_NOTE,
        oklahomaResidencyWardCaveat: false,
      },
    ]);
  });

  it('preserves staggered multi-seat next vote dates for AK city council and IA county supervisor placeholders while keeping non-staggered boards whole and failing 1-seat regressions', async () => {
    const today = '2026-12-27';
    const akRules = rulesFor('AK');
    const iaRules = rulesFor('IA');
    const ilRules = rulesFor('IL');
    if (akRules === null || iaRules === null || ilRules === null) {
      throw new Error('Missing AK, IA, or IL rules');
    }

    const buildTemplateOut = async (
      state: string,
      kind: 'city' | 'county',
      officeKey: string,
    ): Promise<TemplateOutput> => {
      const parsed = StateTemplateSchema.parse(
        parseYaml(
          await readTemplateFile(join(repoRoot(), 'data', 'templates', state.toLowerCase())),
          state.toLowerCase(),
        ),
      );
      const typeIndex = parsed.government_types.findIndex((g) => g.kind === kind);
      const entryIndex = parsed.government_types[typeIndex]?.offices.findIndex(
        (o) => o.key === officeKey,
      );
      expect(typeIndex).toBeGreaterThanOrEqual(0);
      expect(entryIndex).toBeGreaterThanOrEqual(0);
      const termPath = `government_types.${String(typeIndex)}.offices.${String(entryIndex)}.term_years`;
      return {
        schema_version: 1,
        state,
        template: parsed,
        grounded: {
          [termPath]: {
            grounded: true,
            reason: 'grounded',
            checked_at: '2026-12-30T00:00:00.000Z',
            text_sha256: 'a'.repeat(64),
          },
        },
        checked_at: '2026-12-30T00:00:00.000Z',
      };
    };

    // 1. AK placeholder city council: term_years null -> graduated to 7 seats, inherited term_years 3
    //    on annual ak_muni_regular schedule -> retains 2027-10-05 with elected_in_part: true & seatsUp: null.
    const akTemplate = await buildTemplateOut('AK', 'city', 'second-class-city-council-small-a-k');
    const akBeforeRef = sampleRef({
      slug: 'ak-fixture-city-council',
      identity: 'ak-fixture-city-council',
      template_key: 'second-class-city-council-small-a-k',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:020101',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0200101',
      county_geoid: '02013',
      partisan: false,
      schedule: 'ak_muni_regular',
      track_set: 'ak_muni_local',
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: null,
    });
    const akOffice = sampleOffice({
      source_key: akBeforeRef.slug,
      slug: akBeforeRef.slug,
      jurisdiction_key: akBeforeRef.jurisdiction_key,
      district_key: akBeforeRef.district_key,
      office_type_id: 'city-council',
      title: 'Fixture City Council',
      placeholder: true,
      seats: 1,
      body_size: null,
      term_years: null,
      partisan: false,
    });
    const akApplied = applyVerifiedBoardSizes({
      data: verifiedBoardSizesForState(
        {
          schema_version: 1,
          sources: [{ url: 'https://example.gov/ak-city-council' }],
          sizes: [
            {
              state: 'AK',
              unit_key: 'census:020101',
              office_type_id: 'city-council',
              seats: 7,
              basis: 'statute_fixed',
              source: 0,
              grade: 'A',
            },
          ],
          removals: [],
        },
        'AK',
      ),
      offices: [akOffice],
      officeRefs: [akBeforeRef],
      officePowers: [],
      checkedAt: '2026-12-30T00:00:00.000Z',
      template: akTemplate,
    });
    expect(akApplied.sized).toBe(1);
    expect(akApplied.officeRefs[0]?.seats).toBe(7);
    expect(akApplied.officeRefs[0]?.term_years).toBe(3);
    expect(akApplied.officeRefs[0]?.elected_in_part).toBeUndefined();

    const akPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'AK',
      rules: akRules,
      today,
      beforeRefs: [akBeforeRef],
      afterRefs: akApplied.officeRefs,
      updatedSlugs: akApplied.updatedSlugs,
    });
    expect([...akPreserved.preservedSlugs]).toEqual(['ak-fixture-city-council']);
    expect(akPreserved.officeRefs[0]?.elected_in_part).toBe(true);
    const akAfterVote = resolveLocalNextVote({
      ref: akPreserved.officeRefs[0] as OfficeRefRow,
      state: 'AK',
      rules: akRules,
      today,
    });
    expect(akAfterVote.nextVoteDate).toBe('2027-10-05');
    expect(akAfterVote.seatsUp).toBeNull();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'AK',
        rules: akRules,
        today,
        beforeRefs: [akBeforeRef],
        afterRefs: akPreserved.officeRefs,
        removedSlugs: akApplied.removedSlugs,
      }),
    ).toEqual([]);

    // 2. IA placeholder county board of supervisors: term_years null -> graduated to 3 seats,
    //    inherited term_years 4 on biennial ia_county_partisan -> retains 2028-11-07 with
    //    elected_in_part: true & seatsUp: null.
    const iaTemplate = await buildTemplateOut('IA', 'county', 'county-commission-placeholder');
    const iaBeforeRef = sampleRef({
      slug: 'ia-fixture-board-of-supervisors',
      identity: 'ia-fixture-board-of-supervisors',
      template_key: 'county-commission-placeholder',
      office_type_id: 'county-commission',
      jurisdiction_key: 'census:190001',
      jurisdiction_kind: 'county',
      district_key: 'tiger:county:19001',
      county_geoid: '19001',
      partisan: true,
      schedule: 'ia_county_partisan',
      track_set: 'ia_county_partisan',
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: null,
    });
    const iaOffice = sampleOffice({
      source_key: iaBeforeRef.slug,
      slug: iaBeforeRef.slug,
      jurisdiction_key: iaBeforeRef.jurisdiction_key,
      district_key: iaBeforeRef.district_key,
      office_type_id: 'county-commission',
      title: 'Fixture County Board of Supervisors',
      placeholder: true,
      seats: 1,
      body_size: null,
      term_years: null,
      partisan: true,
    });
    const iaApplied = applyVerifiedBoardSizes({
      data: verifiedBoardSizesForState(
        {
          schema_version: 1,
          sources: [{ url: 'https://example.gov/ia-supervisors' }],
          sizes: [
            {
              state: 'IA',
              unit_key: 'census:190001',
              office_type_id: 'county-commission',
              seats: 3,
              basis: 'official_source',
              source: 0,
              grade: 'A',
            },
          ],
          removals: [],
        },
        'IA',
      ),
      offices: [iaOffice],
      officeRefs: [iaBeforeRef],
      officePowers: [],
      checkedAt: '2026-12-30T00:00:00.000Z',
      template: iaTemplate,
    });
    expect(iaApplied.sized).toBe(1);
    expect(iaApplied.officeRefs[0]?.seats).toBe(3);
    expect(iaApplied.officeRefs[0]?.term_years).toBe(4);
    expect(iaApplied.officeRefs[0]?.elected_in_part).toBeUndefined();

    const iaPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'IA',
      rules: iaRules,
      today,
      beforeRefs: [iaBeforeRef],
      afterRefs: iaApplied.officeRefs,
      updatedSlugs: iaApplied.updatedSlugs,
    });
    expect([...iaPreserved.preservedSlugs]).toEqual(['ia-fixture-board-of-supervisors']);
    expect(iaPreserved.officeRefs[0]?.elected_in_part).toBe(true);
    const iaAfterVote = resolveLocalNextVote({
      ref: iaPreserved.officeRefs[0] as OfficeRefRow,
      state: 'IA',
      rules: iaRules,
      today,
    });
    expect(iaAfterVote.nextVoteDate).toBe('2028-11-07');
    expect(iaAfterVote.seatsUp).toBeNull();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'IA',
        rules: iaRules,
        today,
        beforeRefs: [iaBeforeRef],
        afterRefs: iaPreserved.officeRefs,
        removedSlugs: iaApplied.removedSlugs,
      }),
    ).toEqual([]);

    // 3. Non-staggered multi-seat board (4-year term elected every 4 years on il_township):
    //    does NOT receive elected_in_part and keeps seatsUp === seats.
    const ilBeforeRef = sampleRef({
      slug: 'il-fixture-township-trustees',
      identity: 'il-fixture-township-trustees',
      template_key: 'township-trustees',
      office_type_id: 'township-board',
      jurisdiction_key: 'census:170001',
      jurisdiction_kind: 'township',
      district_key: 'tiger:cousub:1700100001',
      county_geoid: '17001',
      partisan: true,
      schedule: 'il_township',
      track_set: 'il_township_caucus',
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: null,
    });
    const ilAfterRef = sampleRef({
      ...ilBeforeRef,
      seats: 4,
      body_size: 4,
      term_years: 4,
    });
    const ilPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'IL',
      rules: ilRules,
      today,
      beforeRefs: [ilBeforeRef],
      afterRefs: [ilAfterRef],
      updatedSlugs: new Set([ilBeforeRef.slug]),
    });
    expect([...ilPreserved.preservedSlugs]).toEqual([]);
    expect(ilPreserved.officeRefs[0]?.elected_in_part).toBeUndefined();
    const ilAfterVote = resolveLocalNextVote({
      ref: ilPreserved.officeRefs[0] as OfficeRefRow,
      state: 'IL',
      rules: ilRules,
      today,
    });
    expect(ilAfterVote.nextVoteDate).toBe('2029-04-03');
    expect(ilAfterVote.seatsUp).toBe(4);

    // 4. Single-seat office losing its next vote is NEVER given elected_in_part and STILL fails
    //    findLostNextVotesAfterBoardSizes.
    const singleSeatBeforeRef = sampleRef({
      slug: 'ak-fixture-mayor',
      identity: 'ak-fixture-mayor',
      template_key: 'second-class-mayor',
      office_type_id: 'mayor',
      jurisdiction_key: 'census:020102',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0200102',
      county_geoid: '02013',
      partisan: false,
      schedule: 'ak_muni_regular',
      track_set: 'ak_muni_local',
      stagger: [],
      seats: 1,
      body_size: 1,
      term_years: null,
    });
    const singleSeatAfterRef = sampleRef({
      ...singleSeatBeforeRef,
      term_years: 3,
    });
    const singlePreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'AK',
      rules: akRules,
      today,
      beforeRefs: [singleSeatBeforeRef],
      afterRefs: [singleSeatAfterRef],
      updatedSlugs: new Set([singleSeatBeforeRef.slug]),
    });
    expect([...singlePreserved.preservedSlugs]).toEqual([]);
    expect(singlePreserved.officeRefs[0]?.elected_in_part).toBeUndefined();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'AK',
        rules: akRules,
        today,
        beforeRefs: [singleSeatBeforeRef],
        afterRefs: singlePreserved.officeRefs,
        removedSlugs: new Set(),
      }),
    ).toEqual([
      {
        slug: 'ak-fixture-mayor',
        beforeNextVote: '2027-10-05',
        schedule: 'ak_muni_regular',
        templateKey: 'second-class-mayor',
      },
    ]);
  });

  it('verifies districted and mixed council board shapes for Houston-Galveston TX and San Diego CA cities', async () => {
    const file = await loadVerifiedBoardSizes();
    const byKey = new Map(
      file.sizes
        .filter((r) => r.office_type_id === 'city-council')
        .map((r) => [`${r.state}|${r.unit_key}`, r] as const),
    );

    const hgacExpected: readonly [string, number, 'district' | 'mixed'][] = [
      ['census:135094', 7, 'mixed'], // Alvin
      ['census:194960', 6, 'district'], // Baytown
      ['census:194834', 5, 'district'], // Clute
      ['census:211871', 6, 'mixed'], // El Campo
      ['census:176001', 4, 'district'], // Freeport
      ['census:187657', 7, 'mixed'], // Fulshear
      ['census:194821', 6, 'district'], // Galveston
      ['census:113606', 4, 'district'], // Hitchcock
      ['census:176405', 8, 'mixed'], // Huntsville
      ['census:135097', 6, 'mixed'], // Iowa Colony
      ['census:176171', 5, 'mixed'], // Katy
      ['census:176138', 4, 'district'], // La Marque
      ['census:176172', 8, 'mixed'], // La Porte
      ['census:176130', 6, 'mixed'], // Missouri City
      ['census:205455', 8, 'district'], // Pasadena
      ['census:209572', 6, 'mixed'], // Rosenberg
      ['census:176132', 6, 'mixed'], // Sugar Land
      ['census:194838', 6, 'mixed'], // Texas City
      ['census:113732', 6, 'mixed'], // Wharton
    ];
    for (const [unitKey, seats, arrangement] of hgacExpected) {
      const row = byKey.get(`TX|${unitKey}`);
      expect(row, `TX ${unitKey}`).toBeDefined();
      expect(row?.seats, `TX ${unitKey} seats`).toBe(seats);
      expect(row?.arrangement, `TX ${unitKey} arrangement`).toBe(arrangement);
    }

    const sanDiegoExpected: readonly string[] = [
      'census:161254', // Carlsbad
      'census:211212', // Chula Vista
      'census:183842', // El Cajon
      'census:183843', // Encinitas
      'census:161255', // Escondido
      'census:207597', // Imperial Beach
      'census:161256', // Oceanside
      'census:100729', // Poway
      'census:161257', // San Marcos
      'census:211981', // Vista
    ];
    for (const unitKey of sanDiegoExpected) {
      const row = byKey.get(`CA|${unitKey}`);
      expect(row, `CA ${unitKey}`).toBeDefined();
      expect(row?.seats, `CA ${unitKey} seats`).toBe(4);
      expect(row?.arrangement, `CA ${unitKey} arrangement`).toBe('district');
    }
  });

  it('verifies districted and mixed board shapes for SC, TN, NJ, and WI', async () => {
    const file = await loadVerifiedBoardSizes();
    const byKey = new Map(
      file.sizes.map((r) => [`${r.state}|${r.unit_key}|${r.office_type_id}`, r] as const),
    );

    // SC cities matching sc-municipal-council-districts + single-member SC school boards.
    expect(byKey.get('SC|census:134420|city-council')?.arrangement).toBe('district'); // Aiken
    expect(byKey.get('SC|census:174911|city-council')?.arrangement).toBe('mixed'); // Florence
    expect(byKey.get('SC|census:209445|city-council')?.arrangement).toBe('mixed'); // Greenville
    expect(byKey.get('SC|census:112948|school-board')).toMatchObject({
      seats: 11,
      arrangement: 'district',
    }); // Beaufort County SD
    expect(byKey.get('SC|census:235856|school-board')).toMatchObject({
      seats: 9,
      arrangement: 'district',
    }); // Sumter County SD

    // TN Cannon County (district) and Knox County (mixed 9+2=11).
    expect(byKey.get('TN|census:175661|county-commission')).toMatchObject({
      seats: 10,
      arrangement: 'district',
    });
    expect(byKey.get('TN|census:175683|county-commission')).toMatchObject({
      seats: 11,
      arrangement: 'mixed',
    });

    // NJ warded Faulkner Act municipalities matching nj-municipal-wards & nj-municipal-cardinal-wards.
    expect(byKey.get('NJ|census:130835|city-council')?.arrangement).toBe('mixed'); // Newark
    expect(byKey.get('NJ|census:109096|city-council')?.arrangement).toBe('mixed'); // Trenton
    expect(byKey.get('NJ|census:130839|city-council')?.arrangement).toBe('mixed'); // Hoboken
    expect(byKey.get('NJ|census:109137|township-board')?.arrangement).toBe('district'); // Winslow Twp
    expect(byKey.get('NJ|census:130897|township-board')?.arrangement).toBe('mixed'); // Woodbridge Twp

    // WI aldermanic cities matching wi-municipal-aldermanic-districts.
    expect(byKey.get('WI|census:136562|city-council')?.arrangement).toBe('district'); // Milwaukee
    expect(byKey.get('WI|census:194227|city-council')?.arrangement).toBe('district'); // Appleton
    expect(byKey.get('WI|census:115067|city-council')?.arrangement).toBe('mixed'); // Platteville
    expect(byKey.get('WI|census:184094|city-council')?.arrangement).toBe('at_large'); // Monroe
  });

  it('verifies grounded board shapes for newly mapped CT, ME, WA, PA, NY, MO, CO, NC, VA, and HI jurisdictions', async () => {
    const file = await loadVerifiedBoardSizes();
    const byKey = new Map(
      file.sizes.map((r) => [`${r.state}|${r.unit_key}|${r.office_type_id}`, r] as const),
    );

    for (const [key, seats, arrangement] of [
      ['CT|census:161447|city-council', 30, 'district'], // New Haven
      ['CT|census:161438|city-council', 21, 'mixed'], // Danbury (14 ward + 7 at-large)
      ['ME|census:166160|city-council', 9, 'mixed'], // Portland (5 district + 3 at-large + mayor)
      ['ME|census:166152|county-commission', 5, 'district'], // Franklin County (2024 expansion)
      ['WA|census:184255|city-council', 9, 'mixed'], // Seattle (7 district + 2 at-large)
      ['WA|census:209716|county-commission', 9, 'district'], // King County
      ['PA|census:133470|city-council', 9, 'district'], // Pittsburgh
      ['PA|census:193970|county-commission', 15, 'mixed'], // Allegheny County (13 district + 2 at-large)
      ['NY|census:186634|city-council', 9, 'district'], // Buffalo
      ['NY|census:131239|city-council', 9, 'mixed'], // Rochester (4 district + 5 at-large)
      ['MO|census:186236|city-council', 12, 'mixed'], // Kansas City (6 district + 6 at-large)
      ['MO|census:168767|county-commission', 7, 'district'], // St. Louis County
      ['MN|census:167605|city-council', 7, 'district'], // Saint Paul
      ['CO|census:194644|city-council', 10, 'mixed'], // Aurora (6 ward + 4 at-large)
      ['NC|census:194744|city-council', 8, 'district'], // Winston-Salem
      ['VA|census:114514|county-commission', 10, 'mixed'], // Fairfax County (9 district + 1 at-large Chair)
      ['HI|census:189877|county-commission', 9, 'at_large'], // Maui County (9 residency areas elected countywide at-large)
    ] as const) {
      expect(byKey.get(key), key).toMatchObject({ seats, arrangement });
    }
    expect(byKey.get('ME|census:166160|city-council')?.mayor_in_number).toBe(true);
  });
});
