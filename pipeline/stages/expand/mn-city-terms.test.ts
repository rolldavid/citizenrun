import { mnRules } from '@citizenrun/rules/states/mn';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadMnCityTerms } from '../../sources/state-results/mn-city-terms.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { derivedCycles } from './derived-cycle.ts';
import { buildElections } from './elections.ts';
import {
  applyMnCityTerms,
  indexMnCityTerms,
  lastRegularFourYearMayorAnchor,
  mnCityMayorDerivedCycles,
} from './mn-city-terms.ts';

function makeOffice(overrides: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: 'mn-rochester-city-mayor',
    slug: 'mn-rochester-city-mayor',
    title: 'Rochester city Mayor',
    office_type_id: 'mayor',
    jurisdiction_key: 'census:167574',
    district_key: 'tiger:place:2754880',
    placeholder: false,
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
    ...overrides,
  });
}

function makeRef(overrides: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'mn-rochester-city-mayor',
    identity: 'mn|census:167574|mayor',
    origin: 's04-expand',
    template_key: 'city-mayor',
    office_type_id: 'mayor',
    jurisdiction_key: 'census:167574',
    jurisdiction_kind: 'city',
    district_key: 'tiger:place:2754880',
    county_geoid: '27109',
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'mn_muni_city',
    track_set: 'mn_muni_no_primary',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: 1,
    population: 120000,
    ...overrides,
  });
}

function makeResult(overrides: Partial<BResult> = {}): BResult {
  return {
    source_key: 'mn-rochester-city-mayor|2026-11-03|general|',
    office_key: 'mn-rochester-city-mayor',
    election_key: 'mn-rochester-city-mayor|2026-11-03|general|',
    election_date: '2026-11-03',
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 200,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates: [
      { name: 'Avery Fixture', party: null, votes: 600, winner: true },
      { name: 'Jordan Placeholder', party: null, votes: 400, winner: false },
    ],
    certified: true,
    takes_office_on: null,
    takes_office_basis: null,
    source_url: 'https://electionresultsfiles.sos.mn.gov/20261103/localprct.txt',
    checked_at: '2026-12-28T00:00:00.000Z',
    ...overrides,
  };
}

describe('Minnesota city term lengths and four-year mayor cycles in stage 4', () => {
  const index = indexMnCityTerms(loadMnCityTerms());

  it('applies verified 2-year and 4-year mayor terms and marks staggered multi-seat councils without overwriting explicit terms', () => {
    const rochesterMayor = makeOffice();
    const adrianMayor = makeOffice({
      source_key: 'mn-adrian-city-mayor',
      slug: 'mn-adrian-city-mayor',
      title: 'Adrian city Mayor',
      jurisdiction_key: 'census:167001',
      district_key: 'tiger:place:2700262',
    });
    const adrianCouncil = makeOffice({
      source_key: 'mn-adrian-city-council',
      slug: 'mn-adrian-city-council',
      title: 'Adrian city Council',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:167001',
      district_key: 'tiger:place:2700262',
      seats: 4,
    });
    const explicitMayor = makeOffice({
      source_key: 'mn-new-hope-city-mayor',
      slug: 'mn-new-hope-city-mayor',
      title: 'New Hope city Mayor',
      jurisdiction_key: 'census:204749',
      district_key: 'tiger:place:2745628',
      term_years: 4,
    });

    const applied = applyMnCityTerms({
      data: index,
      offices: [rochesterMayor, adrianMayor, adrianCouncil, explicitMayor],
      officeRefs: [
        makeRef(),
        makeRef({
          slug: 'mn-adrian-city-mayor',
          identity: 'mn|census:167001|mayor',
          jurisdiction_key: 'census:167001',
          district_key: 'tiger:place:2700262',
        }),
        makeRef({
          slug: 'mn-adrian-city-council',
          identity: 'mn|census:167001|city-council',
          template_key: 'city-council',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:167001',
          district_key: 'tiger:place:2700262',
          seats: 4,
          template_seats: null,
        }),
        makeRef({
          slug: 'mn-new-hope-city-mayor',
          identity: 'mn|census:204749|mayor',
          template_key: 'new-hope-mayor',
          jurisdiction_key: 'census:204749',
          district_key: 'tiger:place:2745628',
          term_years: 4,
        }),
      ],
      checkedAt: '2026-12-28T00:00:00.000Z',
    });

    expect(applied.termsApplied).toBe(3);
    expect(applied.offices.find((o) => o.slug === 'mn-rochester-city-mayor')?.term_years).toBe(4);
    expect(applied.offices.find((o) => o.slug === 'mn-adrian-city-mayor')?.term_years).toBe(2);
    expect(applied.offices.find((o) => o.slug === 'mn-adrian-city-council')?.term_years).toBe(4);
    expect(
      applied.officeRefs.find((r) => r.slug === 'mn-adrian-city-council')?.elected_in_part,
    ).toBe(true);
    expect(applied.offices.find((o) => o.slug === 'mn-new-hope-city-mayor')?.term_years).toBe(4);
  });

  it('gives Rochester mayor 2030 (not 2028) and keeps St. Cloud mayor on 2028 while preserving old rhythm for special elections', () => {
    const rochesterRef = makeRef({ term_years: 4 });
    const stCloudRef = makeRef({
      slug: 'mn-st-cloud-city-mayor',
      identity: 'mn|census:194666|mayor',
      jurisdiction_key: 'census:194666',
      district_key: 'tiger:place:2756896',
      term_years: null,
    });
    const farmingtonRef = makeRef({
      slug: 'mn-farmington-city-mayor',
      identity: 'mn|census:167450|mayor',
      jurisdiction_key: 'census:167450',
      district_key: 'tiger:place:2720618',
      term_years: 4,
    });

    const results: readonly BResult[] = [
      // Rochester regular 2026 general -> anchors 2026 -> next vote 2030
      makeResult(),
      // Farmington regular 2024 general + 2026 special election for unexpired remainder -> stays on 2024/2028 rhythm
      makeResult({
        source_key: 'mn-farmington-city-mayor|2024-11-05|general|',
        office_key: 'mn-farmington-city-mayor',
        election_key: 'mn-farmington-city-mayor|2024-11-05|general|',
        election_date: '2024-11-05',
        kind: 'general',
      }),
      makeResult({
        source_key: 'mn-farmington-city-mayor|2026-11-03|special|',
        office_key: 'mn-farmington-city-mayor',
        election_key: null,
        election_date: '2026-11-03',
        kind: 'special',
      }),
    ];

    const { cycles, held } = derivedCycles({
      refs: [rochesterRef, stCloudRef, farmingtonRef],
      results,
      rules: mnRules,
      state: 'MN',
      today: '2026-12-28',
    });

    expect(cycles.get('mn-rochester-city-mayor')).toMatchObject({ first: 2026, every: 4 });
    expect(cycles.get('mn-farmington-city-mayor')).toMatchObject({ first: 2024, every: 4 });

    const built = buildElections({
      refs: [
        {
          ref: { ...rochesterRef, derived_cycle: cycles.get(rochesterRef.slug) ?? null },
          statewide: false,
        },
        { ref: stCloudRef, statewide: false },
        {
          ref: { ...farmingtonRef, derived_cycle: cycles.get(farmingtonRef.slug) ?? null },
          statewide: false,
        },
      ],
      rules: mnRules,
      state: 'MN',
      today: '2026-12-28',
      now: new Date('2026-12-28T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-04',
      heldCycles: held,
    });

    const datesFor = (slug: string) =>
      built.elections.filter((e) => e.office_key === slug).map((e) => e.election_date);
    expect(datesFor('mn-rochester-city-mayor')).toEqual(['2026-11-03', '2030-11-05']);
    expect(datesFor('mn-st-cloud-city-mayor')).toEqual(['2028-11-07']);
    expect(datesFor('mn-farmington-city-mayor')).toEqual(['2028-11-07']);
  });

  it('anchors all 107 verified 4-year mayors (including the 8 cities with mixed prior years) from their last regular vote without overriding Stage 7 result cycles', () => {
    const fourYearMayors = loadMnCityTerms().filter(
      (r) => r.officeType === 'mayor' && r.termYears === 4,
    );
    expect(fourYearMayors).toHaveLength(107);
    const mixedYearCities = fourYearMayors.filter((r) => r.contestsSeen === '2018 2020 2022 2026');
    expect(mixedYearCities).toHaveLength(8);
    for (const row of fourYearMayors) {
      expect(lastRegularFourYearMayorAnchor(row), row.officeSlug).toBe(2026);
    }

    const slpRef = makeRef({
      slug: 'mn-spring-lake-park-city-mayor',
      identity: 'mn|census:167486|mayor',
      jurisdiction_key: 'census:167486',
      district_key: 'tiger:place:2761996',
      term_years: 4,
    });
    const deephavenRef = makeRef({
      slug: 'mn-deephaven-city-mayor',
      identity: 'mn|census:167489|mayor',
      jurisdiction_key: 'census:167489',
      district_key: 'tiger:place:2715148',
      term_years: 4,
    });
    const rochesterRef = makeRef({ term_years: 4 });
    const resultCycles = new Map([
      [
        'mn-rochester-city-mayor',
        {
          first: 2026,
          every: 4,
          citation: {
            citation: 'Certified results, 2026-11-03 general',
            sourceUrl: 'https://electionresultsfiles.sos.mn.gov/20261103/localprct.txt',
            quote: 'Avery Fixture 600',
            validFrom: '2026-11-03',
            validTo: null,
          },
          result_key: 'mn-rochester-city-mayor|2026-11-03|general|',
          checked_at: '2026-12-28T00:00:00.000Z',
          basis: 'result' as const,
        },
      ],
    ]);

    const fallback = mnCityMayorDerivedCycles({
      data: index,
      refs: [rochesterRef, slpRef, deephavenRef],
      resultCycles,
      checkedAt: '2026-12-28T00:00:00.000Z',
    });
    // Certified result cycle wins for Rochester; fallback fills tie-held Spring Lake Park and mixed-year Deephaven.
    expect(fallback.has('mn-rochester-city-mayor')).toBe(false);
    expect(fallback.get('mn-spring-lake-park-city-mayor')).toMatchObject({ first: 2026, every: 4 });
    expect(fallback.get('mn-deephaven-city-mayor')).toMatchObject({ first: 2026, every: 4 });
  });
});
