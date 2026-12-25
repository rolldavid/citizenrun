import { describe, expect, it } from 'vitest';
import type { BOffice, BOfficePower } from '@citizenrun/shared';
import type { TemplateOutput } from '../../templates/output.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RelevanceDefaults } from '../shared/reference.ts';
import { attachGraduatedPowers } from './graduated-powers.ts';

const CHECKED_AT = '2026-12-20T00:00:00.000Z';

function makeOffice(overrides: Partial<BOffice>): BOffice {
  return {
    source_key: 'zz-city-council',
    slug: 'zz-city-council',
    jurisdiction_key: 'census:990001',
    district_key: 'tiger:place:9900001',
    office_type_id: 'city-council',
    title: 'Fixture City Council',
    placeholder: false,
    seats: 5,
    body_size: 5,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: false,
    party_selection: null,
    electorate: null,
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
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
    ...overrides,
  };
}

function makeRef(overrides: Partial<OfficeRefRow>): OfficeRefRow {
  return {
    slug: 'zz-city-council',
    identity: 'census:990001|city-council|tiger:place:9900001',
    origin: 's04-expand',
    template_key: 'municipal-council',
    office_type_id: 'city-council',
    jurisdiction_key: 'census:990001',
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:9900001',
    county_geoid: '99001',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 5,
    body_size: 5,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 50_000,
    ...overrides,
  };
}

function makeTemplate(entries: readonly OfficeEntry[]): TemplateOutput {
  const template = {
    schema_version: 1 as const,
    state: 'ZZ',
    name: 'Fixture',
    rules_module: 'zz',
    county_pay: 'local' as const,
    calendar_pages: [],
    parties_with_primaries: [],
    county_sets: [],
    government_types: [
      {
        key: 'city',
        kind: 'city' as const,
        unit_type_codes: [2],
        school_levels: null,
        elected: {
          value: true,
          source_url: 'https://example.test/code',
          quote: 'elected city council',
          citation: 'Fixture Code 1',
        },
        offices: [...entries],
      },
    ],
    special_districts: [],
    statewide: [],
    legislature: [],
    federal: { us_house: {}, us_senate: {} },
    party_committee: {
      unit: 'county' as const,
      selection: {
        value: 'none' as const,
        source_url: 'https://example.test/party',
        quote: 'none',
        citation: 'Fixture Code 2',
      },
      seats_rule: {
        value: 'none',
        source_url: 'https://example.test/party',
        quote: 'none',
        citation: 'Fixture Code 2',
      },
      term_years: null,
      parties: ['democratic'],
      offices: [],
    },
    notes: null,
  } as unknown as StateTemplate;
  return {
    schema_version: 1,
    state: 'ZZ',
    template,
    grounded: {
      'government_types.0.offices.0.powers.0': {
        grounded: true,
        reason: 'grounded',
        checked_at: CHECKED_AT,
        text_sha256: 'a'.repeat(64),
      },
    },
    checked_at: CHECKED_AT,
  };
}

const COUNCIL_ENTRY: OfficeEntry = {
  key: 'municipal-council',
  office_type: 'city-council',
  applies_to: null,
  title: '{jurisdiction} Council',
  seats: { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
  body_size: null,
  stagger: [],
  term_years: null,
  term_limit_terms: null,
  term_start: null,
  retention: null,
  schedule: 'zz_general',
  track_set: 'zz_default',
  partisan: null,
  powers: [
    {
      power: 'zoning-land-use',
      relevance: 3,
      source_url: 'https://example.test/zoning',
      quote: 'The legislative body of each city may adopt zoning ordinances.',
      citation: 'Fixture Code 10-1',
    },
  ],
  pay: { local: true },
  pay_range: null,
  benefits: null,
  eligibility: [],
  job_restrictions: [],
  district: null,
  wikidata_position: null,
  roster_url: null,
  placeholder: true,
};

const DEFAULTS: RelevanceDefaults = new Map([
  [
    'city-council',
    new Map<string, 1 | 2 | 3>([
      ['zoning-land-use', 3],
      ['property-tax-levy', 2],
    ]),
  ],
  ['mayor', new Map<string, 1 | 2 | 3>([['police-jail-budget', 2]])],
]);

describe('attachGraduatedPowers', () => {
  it('attaches cited template powers when a placeholder or unsized office graduates', () => {
    const out = attachGraduatedPowers({
      state: 'ZZ',
      template: makeTemplate([COUNCIL_ENTRY]),
      offices: [makeOffice({ slug: 'zz-portland-council', placeholder: false })],
      officeRefs: [makeRef({ slug: 'zz-portland-council', template_key: 'municipal-council' })],
      officePowers: [],
      relevanceDefaults: DEFAULTS,
    });
    expect(out.fromTemplate).toBe(1);
    expect(out.fromDefaults).toBe(0);
    expect(out.officePowers).toEqual([
      {
        source_key: 'zz-portland-council|zoning-land-use',
        office_key: 'zz-portland-council',
        power_id: 'zoning-land-use',
        relevance: 3,
        quote: 'The legislative body of each city may adopt zoning ordinances.',
        source_url: 'https://example.test/zoning',
        confidence: 'medium',
        checked_at: CHECKED_AT,
      },
    ]);
  });

  it('falls back to national relevance defaults for graduated step-3 offices with no template entry', () => {
    const out = attachGraduatedPowers({
      state: 'ZZ',
      template: makeTemplate([COUNCIL_ENTRY]),
      offices: [makeOffice({ slug: 'zz-boulder-council', placeholder: false })],
      officeRefs: [makeRef({ slug: 'zz-boulder-council', template_key: null })],
      officePowers: [],
      relevanceDefaults: DEFAULTS,
    });
    expect(out.fromTemplate).toBe(0);
    expect(out.fromDefaults).toBe(2);
    expect(out.officePowers.map((row) => [row.office_key, row.power_id, row.confidence])).toEqual([
      ['zz-boulder-council', 'property-tax-levy', 'low'],
      ['zz-boulder-council', 'zoning-land-use', 'low'],
    ]);
  });

  it('never attaches powers to placeholder offices or overwrites existing powers', () => {
    const existing: BOfficePower = {
      source_key: 'zz-existing-council|zoning-land-use',
      office_key: 'zz-existing-council',
      power_id: 'zoning-land-use',
      relevance: 3,
      quote: 'Existing charter quote.',
      source_url: 'https://example.test/charter',
      confidence: 'medium',
      checked_at: CHECKED_AT,
    };
    const out = attachGraduatedPowers({
      state: 'ZZ',
      template: makeTemplate([COUNCIL_ENTRY]),
      offices: [
        makeOffice({ slug: 'zz-placeholder-council', placeholder: true }),
        makeOffice({ slug: 'zz-existing-council', placeholder: false }),
      ],
      officeRefs: [
        makeRef({ slug: 'zz-placeholder-council', template_key: 'municipal-council' }),
        makeRef({ slug: 'zz-existing-council', template_key: 'municipal-council' }),
      ],
      officePowers: [existing],
      relevanceDefaults: DEFAULTS,
    });
    expect(out.fromTemplate).toBe(0);
    expect(out.fromDefaults).toBe(0);
    expect(out.officePowers).toEqual([existing]);
  });
});
