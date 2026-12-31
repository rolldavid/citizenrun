import { BOfficePowerSchema, BOfficeSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice, BOfficePower } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { FactSchema } from '../../lib/facts.ts';
import type { Fact } from '../../lib/facts.ts';
import { CharterRecordSchema } from '../../sources/corpus-charters.ts';
import type { CharterRecord } from '../../sources/corpus-charters.ts';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import type { BodyOffice } from '../local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../s09-local.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  LEGAL_SIZES_ROSTER_CITATION,
  applyBodyPagePlaceholders,
  applyCharterOffices,
  hasLegalSizeGapOfTwo,
} from './charter-offices.ts';
import type { ExpandUnit } from './units.ts';

const CHECKED = '2026-12-15T12:00:00.000Z';
const CHARTER_URL = 'https://codes.example.test/fixture-city/charter/2.01';
const BODY_URL = 'https://www.fixturecity.example.gov/city-council';

function unit(overrides: Partial<ExpandUnit> = {}): ExpandUnit {
  return {
    key: 'census:990002',
    kind: 'city',
    name: 'Fixture City city',
    population: 45_000,
    ownDistrictKey: 'tiger:place:9900002',
    exactViaKeys: [],
    placeGeoid: '9900002',
    countyGeoid: '99001',
    functionName: null,
    schoolLevel: null,
    unitTypeCode: null,
    censusActive: true,
    timezone: null,
    ...overrides,
  };
}

function office(overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: 'zz-fixture-city-city-council',
    slug: 'zz-fixture-city-city-council',
    jurisdiction_key: 'census:990002',
    district_key: 'tiger:place:9900002',
    office_type_id: 'city-council',
    title: 'Fixture City Council',
    placeholder: true,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: null,
    party_selection: null,
    full_time: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    meeting_times: null,
    fits_day_job: null,
    eligibility: null,
    vacant_seats_up_next: null,
    body_page_url: null,
    contact_url: null,
    electorate: null,
    where_to_file: null,
    filing_fee_cents: null,
    signatures_required: null,
    field_meta: {},
    ...overrides,
  });
}

function officeRef(row: BOffice): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: row.slug,
    identity: `${row.jurisdiction_key}|city-council|${row.district_key}`,
    origin: 's04-expand',
    jurisdiction_key: row.jurisdiction_key,
    jurisdiction_kind: 'city',
    district_key: row.district_key,
    office_type_id: row.office_type_id,
    template_key: 'city-council',
    party: null,
    party_selection: null,
    partisan: null,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: row.seats,
    body_size: row.body_size,
    term_years: row.term_years,
    pay_annual_cents: row.pay_annual_cents,
    pay_range: null,
    template_seats: null,
    population: 45_000,
    county_geoid: '99001',
    derived_cycle: null,
  });
}

function proof(quote: string) {
  return {
    source_url: CHARTER_URL,
    quote,
    citation: 'Fixture City Charter § 2.01',
    node_id: 'node-1',
    as_of: CHECKED,
    as_of_basis: 'stated' as const,
  };
}

function charterRecord(overrides: Partial<CharterRecord> = {}): CharterRecord {
  return CharterRecordSchema.parse({
    state: 'ZZ',
    jurisdiction: 'ZZ-FIXTURECITY',
    status: 'hydrated',
    read_at: CHECKED,
    calls: 5,
    jurisdiction_name: 'Fixture City',
    level: 'municipal',
    office_type: 'city-council',
    code_body: 'Charter of the City of Fixture City',
    fields: {
      body_size: {
        value: 7,
        ...proof('The City Council consists of seven (7) members elected by districts.'),
      },
      arrangement: {
        value: 'by_district',
        ...proof('The City Council consists of seven (7) members elected by districts.'),
      },
      term_years: {
        value: 4,
        ...proof('Council members shall serve four-year terms.'),
      },
      term_limit_terms: {
        value: 2,
        ...proof('No person shall serve more than two consecutive full terms as a council member.'),
      },
      election_cycle: null,
      full_time: {
        value: false,
        ...proof('Council members shall serve part-time.'),
      },
      pay: {
        value: { kind: 'salary', amount_cents: 1_200_000, period: 'year' },
        ...proof('Each council member shall receive a salary of $12,000 per year.'),
      },
    },
    powers: [
      {
        power: 'zoning-land-use',
        relevance: 3,
        ...proof('The Council shall have power to adopt zoning ordinances.'),
      },
    ],
    dropped: { no_official_url: 0, not_grounded: 0, value_not_in_quote: 0, conflict: 0 },
    ...overrides,
  });
}

describe('applyCharterOffices', () => {
  it('graduates a placeholder municipal council with full proofs, updates officeRefs, and adds charter powers', () => {
    const placeholder = office();
    const out = applyCharterOffices({
      records: [charterRecord()],
      units: [unit()],
      offices: [placeholder],
      officeRefs: [officeRef(placeholder)],
      officePowers: [],
    });

    expect(out.counts).toEqual({
      charter_matched: 1,
      charter_placeholder_replaced: 1,
      charter_filled: 0,
      charter_powers: 1,
    });
    const graduated = out.offices[0];
    expect(graduated).toMatchObject({
      slug: placeholder.slug,
      placeholder: false,
      seats: 7,
      body_size: 7,
      term_years: 4,
      term_limit_terms: 2,
      full_time: false,
      pay_kind: 'salary',
      pay_amount_cents: 1_200_000,
      pay_period: 'year',
      pay_annual_cents: 1_200_000,
    });
    expect(graduated?.field_meta['seats']).toMatchObject({
      source_url: CHARTER_URL,
      rule_citation: 'Fixture City Charter § 2.01',
      confidence: 'medium',
    });
    expect(out.officeRefs[0]).toMatchObject({
      slug: placeholder.slug,
      seats: 7,
      body_size: 7,
      term_years: 4,
      pay_annual_cents: 1_200_000,
    });
    expect(out.officePowers).toEqual([
      BOfficePowerSchema.parse({
        source_key: `${placeholder.slug}|zoning-land-use`,
        office_key: placeholder.slug,
        power_id: 'zoning-land-use',
        relevance: 3,
        quote: 'The Council shall have power to adopt zoning ordinances.',
        source_url: CHARTER_URL,
        confidence: 'medium',
        checked_at: CHECKED,
      }),
    ]);
  });

  it('keeps a placeholder when the charter has no body_size, and never attaches powers to placeholders', () => {
    const placeholder = office();
    const record = charterRecord();
    const withoutSize = { ...record, fields: { ...record.fields, body_size: null } };
    const out = applyCharterOffices({
      records: [withoutSize],
      units: [unit()],
      offices: [placeholder],
      officeRefs: [officeRef(placeholder)],
      officePowers: [],
    });
    expect(out.counts).toEqual({
      charter_matched: 1,
      charter_placeholder_replaced: 0,
      charter_filled: 0,
      charter_powers: 0,
    });
    expect(out.offices[0]?.placeholder).toBe(true);
    expect(out.officePowers).toEqual([]);
  });

  it('fills only uncited null columns on non-placeholder offices and deduplicates existing powers', () => {
    const modeled = office({
      placeholder: false,
      seats: 1,
      body_size: 7,
      term_years: 2,
      field_meta: {
        term_years: {
          source_url: 'https://statutes.example.test/2',
          quote: 'two years',
          confidence: 'medium',
          checked_at: CHECKED,
        },
      },
    });
    const existingPower: BOfficePower = BOfficePowerSchema.parse({
      source_key: `${modeled.slug}|zoning-land-use`,
      office_key: modeled.slug,
      power_id: 'zoning-land-use',
      relevance: 3,
      quote: 'Existing zoning power.',
      source_url: 'https://statutes.example.test/zoning',
      confidence: 'high',
      checked_at: CHECKED,
    });
    const out = applyCharterOffices({
      records: [charterRecord()],
      units: [unit()],
      offices: [modeled],
      officeRefs: [officeRef(modeled)],
      officePowers: [existingPower],
    });
    expect(out.counts).toEqual({
      charter_matched: 1,
      charter_placeholder_replaced: 0,
      charter_filled: 1,
      charter_powers: 0,
    });
    expect(out.offices[0]).toMatchObject({
      placeholder: false,
      seats: 1,
      body_size: 7,
      term_years: 2,
      term_limit_terms: 2,
      full_time: false,
      pay_annual_cents: 1_200_000,
    });
    expect(out.officePowers).toEqual([existingPower]);
  });

  it('drops implausible pay while keeping valid graduation, and skips implausible body_size', () => {
    const placeholder = office();
    const record = charterRecord();
    const badPay = {
      ...record,
      fields: {
        ...record.fields,
        pay: {
          value: {
            kind: 'per_meeting' as const,
            amount_cents: 900_000,
            period: 'meeting' as const,
          },
          ...proof('Each council member receives $9,000 per meeting.'),
        },
      },
    };
    const out = applyCharterOffices({
      records: [badPay],
      units: [unit()],
      offices: [placeholder],
      officeRefs: [officeRef(placeholder)],
      officePowers: [],
    });
    expect(out.offices[0]?.placeholder).toBe(false);
    expect(out.offices[0]?.seats).toBe(7);
    expect(out.offices[0]?.pay_amount_cents).toBeNull();

    const hugeSize = {
      ...record,
      fields: {
        ...record.fields,
        body_size: { value: 250, ...proof('The City Council consists of 250 members.') },
      },
    };
    const skipped = applyCharterOffices({
      records: [hugeSize],
      units: [unit()],
      offices: [placeholder],
      officeRefs: [officeRef(placeholder)],
      officePowers: [],
    });
    expect(skipped.offices[0]?.placeholder).toBe(true);
    expect(skipped.counts.charter_placeholder_replaced).toBe(0);
  });
});

describe('applyBodyPagePlaceholders', () => {
  const fact = (
    key: string,
    field: 'body_size' | 'term_years',
    value: number,
    quote: string,
    sourceUrl = BODY_URL,
  ): Fact =>
    FactSchema.parse({
      table: 'offices',
      key,
      field,
      value,
      evidence: {
        kind: 'page',
        value,
        source_url: sourceUrl,
        quote,
        rule_citation: null,
        checked_at: CHECKED,
      },
      origin: 's09-local',
    });

  it('graduates a placeholder municipal council from quote-verified body_size and term_years facts', () => {
    const placeholder = office();
    const out = applyBodyPagePlaceholders({
      facts: [
        fact(
          placeholder.slug,
          'body_size',
          5,
          'The City Council is made up of five members elected at large to staggered four-year terms.',
        ),
        fact(
          placeholder.slug,
          'term_years',
          4,
          'The City Council is made up of five members elected at large to staggered four-year terms.',
        ),
      ],
      offices: [placeholder],
      officeRefs: [officeRef(placeholder)],
    });
    expect(out.replaced).toBe(1);
    expect(out.offices[0]).toMatchObject({
      slug: placeholder.slug,
      placeholder: false,
      seats: 5,
      body_size: 5,
      term_years: 4,
    });
    expect(out.offices[0]?.field_meta['seats']).toEqual({
      source_url: BODY_URL,
      quote:
        'The City Council is made up of five members elected at large to staggered four-year terms.',
      confidence: 'medium',
      checked_at: CHECKED,
    });
    expect(out.officeRefs[0]).toMatchObject({
      slug: placeholder.slug,
      seats: 5,
      body_size: 5,
      term_years: 4,
    });
  });

  it('refuses ungrounded quotes, conflicting body_size facts, non-placeholder offices, and non-municipal types', () => {
    const council = office();
    const school = office({
      source_key: 'zz-fixture-school-board',
      slug: 'zz-fixture-school-board',
      office_type_id: 'school-board',
      title: 'Fixture School Board',
    });
    const modeled = office({
      source_key: 'zz-modeled-council',
      slug: 'zz-modeled-council',
      placeholder: false,
      seats: 7,
      body_size: 7,
    });
    // Conflicting body_size facts on council, mismatched quote, school board excluded, modeled untouched.
    const out = applyBodyPagePlaceholders({
      facts: [
        fact(council.slug, 'body_size', 5, 'The City Council has five members.'),
        fact(council.slug, 'body_size', 7, 'The City Council has seven members.'),
        fact(school.slug, 'body_size', 5, 'The School Board has five members.'),
        fact(modeled.slug, 'body_size', 9, 'The City Council has nine members.'),
      ],
      offices: [council, school, modeled],
      officeRefs: [officeRef(council), officeRef(school), officeRef(modeled)],
    });
    expect(out.replaced).toBe(0);
    expect(out.offices.find((o) => o.slug === council.slug)?.placeholder).toBe(true);
    expect(out.offices.find((o) => o.slug === school.slug)?.placeholder).toBe(true);
    expect(out.offices.find((o) => o.slug === modeled.slug)?.seats).toBe(7);

    // Value not present in quote is rejected.
    const ungrounded = applyBodyPagePlaceholders({
      facts: [fact(council.slug, 'body_size', 5, 'The City Council meets on Tuesday.')],
      offices: [council],
      officeRefs: [officeRef(council)],
    });
    expect(ungrounded.replaced).toBe(0);
    expect(ungrounded.offices[0]?.placeholder).toBe(true);
  });

  it('graduates proven-elected school boards and special-district boards while refusing appointed boards', () => {
    const electedSchool = office({
      source_key: 'zz-elected-school-board',
      slug: 'zz-elected-school-board',
      office_type_id: 'school-board',
      title: 'Fixture ISD Board of Trustees',
    });
    const electedSchoolRef = OfficeRefRowSchema.parse({
      ...officeRef(electedSchool),
      jurisdiction_kind: 'school_district',
      schedule: 'zz_school_may',
    });

    const electedWater = office({
      source_key: 'zz-elected-water-board',
      slug: 'zz-elected-water-board',
      office_type_id: 'water-district-board',
      title: 'Fixture Water District Board of Directors',
    });
    const electedWaterRef = OfficeRefRowSchema.parse({
      ...officeRef(electedWater),
      jurisdiction_kind: 'special_district',
      schedule: null,
    });

    const appointedDistrict = office({
      source_key: 'zz-appointed-hospital-board',
      slug: 'zz-appointed-hospital-board',
      office_type_id: 'hospital-district-board',
      title: 'Fixture Hospital District Board of Managers',
    });
    const appointedDistrictRef = OfficeRefRowSchema.parse({
      ...officeRef(appointedDistrict),
      jurisdiction_kind: 'special_district',
      schedule: 'zz_no_public_election',
    });

    const unverifiedSpecial = office({
      source_key: 'zz-unverified-fire-board',
      slug: 'zz-unverified-fire-board',
      office_type_id: 'fire-district-board',
      title: 'Fixture Fire District Board',
    });
    const unverifiedSpecialRef = OfficeRefRowSchema.parse({
      ...officeRef(unverifiedSpecial),
      jurisdiction_kind: 'special_district',
      schedule: 'zz_no_public_election',
    });

    const out = applyBodyPagePlaceholders({
      facts: [
        fact(
          electedSchool.slug,
          'body_size',
          7,
          'The Board of Trustees consists of seven members serving four-year terms.',
        ),
        fact(
          electedWater.slug,
          'body_size',
          5,
          'The District is governed by five locally elected directors.',
        ),
        fact(
          appointedDistrict.slug,
          'body_size',
          5,
          'The five members of the Board of Managers are appointed by the County Commissioners Court.',
        ),
        fact(
          unverifiedSpecial.slug,
          'body_size',
          5,
          'The Fire District Board consists of five members.',
        ),
      ],
      offices: [electedSchool, electedWater, appointedDistrict, unverifiedSpecial],
      officeRefs: [electedSchoolRef, electedWaterRef, appointedDistrictRef, unverifiedSpecialRef],
    });

    expect(out.replaced).toBe(2);
    expect(out.offices.find((o) => o.slug === electedSchool.slug)).toMatchObject({
      placeholder: false,
      seats: 7,
      body_size: 7,
    });
    expect(out.offices.find((o) => o.slug === electedWater.slug)).toMatchObject({
      placeholder: false,
      seats: 5,
      body_size: 5,
    });
    expect(out.offices.find((o) => o.slug === appointedDistrict.slug)?.placeholder).toBe(true);
    expect(out.offices.find((o) => o.slug === unverifiedSpecial.slug)?.placeholder).toBe(true);
  });

  it('graduates an unsized statutory office (seat_count_known: false) when body_size is proven', () => {
    const unsized = office({
      placeholder: false,
      seat_count_known: false,
      seats: 1,
      body_size: null,
    });
    const out = applyBodyPagePlaceholders({
      facts: [fact(unsized.slug, 'body_size', 7, 'The City Council consists of 7 members.')],
      offices: [unsized],
      officeRefs: [{ ...officeRef(unsized), seat_count_known: false }],
    });
    expect(out.replaced).toBe(1);
    expect(out.offices[0]).toMatchObject({
      placeholder: false,
      seats: 7,
      body_size: 7,
    });
    expect(out.offices[0]?.seat_count_known).toBeUndefined();
    expect(out.officeRefs[0]?.seats).toBe(7);
  });

  it('infers board size from one full official roster when count matches gap-of-two legal_sizes and holds even/missing counts', () => {
    expect(hasLegalSizeGapOfTwo([5, 7])).toBe(true);
    expect(hasLegalSizeGapOfTwo([3, 5, 7, 9])).toBe(true);
    expect(hasLegalSizeGapOfTwo([5, 6, 7])).toBe(false);
    expect(hasLegalSizeGapOfTwo([5])).toBe(false);
    expect(hasLegalSizeGapOfTwo(undefined)).toBe(false);

    const makeSchoolBoardScenario = (
      unitName: string,
      censusKey: string,
      slug: string,
      memberEntries: readonly {
        readonly name: string;
        readonly title?: string;
        readonly role?: string | null;
      }[],
      opts: { readonly legalSizes?: readonly number[]; readonly directory?: string } = {},
    ) => {
      const unitRow: BJurisdiction = {
        source_key: censusKey,
        state: 'AR',
        kind: 'school_district',
        name: unitName,
        census_id: censusKey.slice('census:'.length),
        parent_key: null,
        population: 12_000,
        website: 'https://sample-schools.example.gov/',
        timezone: null,
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      };
      const boffice = office({
        source_key: slug,
        slug,
        title: `${unitName} Board of Directors`,
        office_type_id: 'school-board',
        jurisdiction_key: censusKey,
        district_key: `tiger:unsd:05${censusKey.slice(-5)}`,
        placeholder: false,
        seat_count_known: false,
        seats: 1,
        body_size: null,
        partisan: false,
      });
      const ref = OfficeRefRowSchema.parse({
        ...officeRef(boffice),
        jurisdiction_kind: 'school_district',
        template_key: 'board-of-directors',
        schedule: 'ar_school_board',
        seat_count_known: false,
        ...(opts.legalSizes !== undefined ? { legal_sizes: [...opts.legalSizes] } : {}),
      });
      const bodyOffice: BodyOffice = {
        slug,
        title: boffice.title,
        jurisdictionKey: censusKey,
        officeTypeId: 'school-board',
        seats: 1,
        label: null,
      };
      const rows = memberEntries
        .map((m) =>
          directoryHolderOf(
            directoryRow({
              directory: opts.directory ?? 'ar-ade-school-boards',
              unit: { state: 'AR', name: unitName, kind: 'school_district', county: null },
              officeTitle: m.title ?? 'School Board Member',
              bodyName: 'Board of Directors',
              holder: holderName(m.name),
              role: m.role ?? null,
              selection: 'elected',
              sourceUrl: 'https://myschoolinfo.arkansas.gov/Districts/Detail/0101000?FY=36',
              quote: `${unitName} | School Board Member | ${m.name}`,
              readOn: '2026-12-28',
            }),
          ),
        )
        .filter((h): h is NonNullable<typeof h> => h !== null);

      const placed = placeDirectoryRows({
        rows,
        units: [unitRow],
        offices: [bodyOffice],
        refs: [ref],
        records: new Map([
          [slug, { title: boffice.title, placeholder: false, seat_count_known: false }],
        ]),
        checkedAt: CHECKED,
        today: '2026-12-28',
      });
      const graduated = applyBodyPagePlaceholders({
        facts: placed.facts,
        offices: [boffice],
        officeRefs: [ref],
      });
      return { placed, graduated };
    };

    // 7 members on an AR school board (legal_sizes: [5, 7]) -> graduates cleanly to 7 seats!
    const sevenNames = [
      { name: 'Alex Mercer' },
      { name: 'Jamie Novak' },
      { name: 'Morgan Reid' },
      { name: 'Casey Quinn' },
      { name: 'Taylor Brooks' },
      { name: 'Jordan Ellis' },
      { name: 'Avery Shaw' },
    ];
    const seven = makeSchoolBoardScenario(
      'Oakridge School District',
      'census:991001',
      'ar-oakridge-sd-board',
      sevenNames,
      { legalSizes: [5, 7] },
    );
    expect(
      seven.placed.facts.some(
        (f) =>
          f.field === 'body_size' &&
          f.value === 7 &&
          f.evidence.rule_citation === LEGAL_SIZES_ROSTER_CITATION,
      ),
    ).toBe(true);
    expect(seven.graduated.replaced).toBe(1);
    expect(seven.graduated.offices[0]?.seats).toBe(7);
    expect(seven.graduated.offices[0]?.body_size).toBe(7);

    // 5 members -> graduates cleanly to 5 seats!
    const five = makeSchoolBoardScenario(
      'Cedar Valley School District',
      'census:991002',
      'ar-cedar-valley-sd-board',
      sevenNames.slice(0, 5),
      { legalSizes: [5, 7] },
    );
    expect(five.graduated.replaced).toBe(1);
    expect(five.graduated.offices[0]?.seats).toBe(5);

    // 6 members (e.g. Hot Springs prints 6 — even number not in [5, 7]) -> HELD!
    const six = makeSchoolBoardScenario(
      'Hot Springs Sample School District',
      'census:991003',
      'ar-hot-springs-sd-board',
      sevenNames.slice(0, 6),
      { legalSizes: [5, 7] },
    );
    expect(six.placed.facts.filter((f) => f.field === 'body_size')).toEqual([]);
    expect(six.graduated.replaced).toBe(0);
    expect(six.graduated.offices[0]?.body_size).toBeNull();

    // 4 members + 1 Superintendent (non-voting staff excluded!) -> effective count 4 -> HELD!
    const withSupt = makeSchoolBoardScenario(
      'Pinecrest School District',
      'census:991004',
      'ar-pinecrest-sd-board',
      [...sevenNames.slice(0, 4), { name: 'Pat Jordan', role: 'Superintendent' }],
      { legalSizes: [5, 7] },
    );
    expect(withSupt.graduated.replaced).toBe(0);

    // Gap of 1 ([5, 6, 7]) -> NEVER inferred!
    const gapOne = makeSchoolBoardScenario(
      'GapOne School District',
      'census:991005',
      'ar-gap-one-sd-board',
      sevenNames.slice(0, 5),
      { legalSizes: [5, 6, 7] },
    );
    expect(gapOne.graduated.replaced).toBe(0);

    // Candidate filer list or missing legal_sizes -> NEVER inferred!
    const filerList = makeSchoolBoardScenario(
      'FilerList School District',
      'census:991006',
      'ar-filer-list-sd-board',
      sevenNames.slice(0, 5),
      { legalSizes: [5, 7], directory: 'or-orestar-filers' },
    );
    expect(filerList.graduated.replaced).toBe(0);

    const noLegalSizes = makeSchoolBoardScenario(
      'NoLaw School District',
      'census:991007',
      'ar-no-law-sd-board',
      sevenNames.slice(0, 5),
      {},
    );
    expect(noLegalSizes.graduated.replaced).toBe(0);
  });

  it('keeps an office unchanged and increments skippedInvalid instead of throwing when schema validation fails', () => {
    const bad = {
      ...office({
        source_key: 'zz-bad-council',
        slug: 'zz-bad-council',
      }),
      // Empty title triggers BOfficeSchema.safeParse failure when attempting to graduate.
      title: '',
    };
    const good = office({
      source_key: 'zz-good-council',
      slug: 'zz-good-council',
    });
    const out = applyBodyPagePlaceholders({
      facts: [
        fact(bad.slug, 'body_size', 5, 'The City Council has five members.'),
        fact(good.slug, 'body_size', 7, 'The City Council has seven members.'),
      ],
      offices: [bad, good],
      officeRefs: [officeRef(bad), officeRef(good)],
    });
    expect(out.skippedInvalid).toBe(1);
    expect(out.replaced).toBe(1);
    expect(out.offices.find((o) => o.slug === bad.slug)).toEqual(bad);
    expect(out.offices.find((o) => o.slug === good.slug)).toMatchObject({
      placeholder: false,
      seats: 7,
      body_size: 7,
    });
  });
});
