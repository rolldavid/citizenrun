import { describe, expect, it } from 'vitest';
import {
  classifyPayDecisionStage,
  findPayAuthorityFallback,
  findPayAuthorityStructuredPay,
  isDisplayablePayStage,
  loadPayAuthorityRules,
  summarizePayAuthorityCoverage,
} from './authority-rules.ts';
import { NO_PAY_INPUTS, officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';

const NOW = new Date('2026-12-30T12:00:00.000Z');

describe('data/pay/authority-rules.yaml', () => {
  it('loads and validates all statutory pay-authority fallback rules nationwide', () => {
    const rules = loadPayAuthorityRules();
    expect(rules.length).toBeGreaterThanOrEqual(200);
    expect(Object.isFrozen(rules)).toBe(true);

    const summary = summarizePayAuthorityCoverage(rules);
    expect(summary.officialTextRules).toBeGreaterThanOrEqual(80);
    expect(summary.activeFallbackRules).toBeGreaterThanOrEqual(150);
    expect(summary.activeOpenOfficesCovered).toBeGreaterThanOrEqual(100_000);
    expect(summary.lawNamesNoPayRules).toBeGreaterThanOrEqual(6);
  });

  it('produces valid FieldMetaRow proof for every active authority rule including quote-less official_text entries', () => {
    const rules = loadPayAuthorityRules();
    const kindSample = {
      city: { jurisdiction_kind: 'city', office_type_id: 'city-council' },
      township: { jurisdiction_kind: 'township', office_type_id: 'township-board' },
      county_board: { jurisdiction_kind: 'county', office_type_id: 'county-commission' },
      county_officers: { jurisdiction_kind: 'county', office_type_id: 'county-clerk' },
      school_district: { jurisdiction_kind: 'school_district', office_type_id: 'school-board' },
      special_district: {
        jurisdiction_kind: 'special_district',
        office_type_id: 'special-district-board',
      },
      courts: { jurisdiction_kind: 'county', office_type_id: 'trial-judge' },
    } as const;

    let checked = 0;
    for (const rule of rules) {
      if (
        rule.verified === 'unverified' ||
        rule.form === 'law_names_no_pay' ||
        rule.form === 'none' ||
        rule.set_by === null ||
        rule.source_url === null
      ) {
        continue;
      }
      const sample = kindSample[rule.office_kind];
      const population =
        rule.population_min !== null
          ? rule.population_min
          : rule.population_max !== null
            ? rule.population_max
            : 10_000;
      const unitName =
        rule.name_pattern === 'public water district'
          ? 'Oakwood Public Water District'
          : rule.name_pattern === 'watershed'
            ? 'Prairie Watershed District'
            : 'Fixture Unit';
      const match = findPayAuthorityFallback(
        {
          state: rule.state,
          jurisdiction_kind: sample.jurisdiction_kind,
          office_type_id: sample.office_type_id,
          special_district_function: rule.district_function,
          unit_name: unitName,
          population,
          placeholder: false,
        },
        [rule],
        NOW,
      );
      expect(match, rule.key).not.toBeNull();
      expect(match?.meta.confidence, rule.key).toBe(
        rule.verified === 'official_text' && rule.quote !== null ? 'medium' : 'low',
      );
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(150);
  });

  it('resolves verified statutory fallbacks for AK, WI, CT, and VT municipal offices', () => {
    const rules = loadPayAuthorityRules();

    const akCity = findPayAuthorityFallback(
      {
        state: 'AK',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        special_district_function: null,
        population: 8000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(akCity?.set_by).toBe('governing_body');
    expect(akCity?.meta.rule_citation).toContain('29.20.620');
    expect(akCity?.meta.quote).toContain('The governing body shall by ordinance');

    const wiCity = findPayAuthorityFallback(
      {
        state: 'WI',
        jurisdiction_kind: 'city',
        office_type_id: 'mayor',
        special_district_function: null,
        population: 25000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(wiCity?.set_by).toBe('council');
    expect(wiCity?.meta.rule_citation).toContain('62.09(6)(a)');

    const ctTown = findPayAuthorityFallback(
      {
        state: 'CT',
        jurisdiction_kind: 'township',
        office_type_id: 'township-board',
        special_district_function: null,
        population: 12000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(ctTown?.set_by).toBe('governing_body');
    expect(ctTown?.meta.rule_citation).toContain('7-460');

    const vtCity = findPayAuthorityFallback(
      {
        state: 'VT',
        jurisdiction_kind: 'city',
        office_type_id: 'mayor',
        special_district_function: null,
        population: 15000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(vtCity?.set_by).toBe('town_meeting');
    expect(vtCity?.meta.rule_citation).toContain('24 V.S.A. 932');
  });

  it('respects Kansas city class split and never emits set_by for law_names_no_pay or landowner districts', () => {
    const rules = loadPayAuthorityRules();

    // KS second-class city (2,000-24,999): K.S.A. 14-201 applies
    const ksSecond = findPayAuthorityFallback(
      {
        state: 'KS',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        special_district_function: null,
        population: 5000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(ksSecond?.set_by).toBe('council');
    expect(ksSecond?.meta.rule_citation).toBe('K.S.A. 14-201');

    // KS third-class city (<2,000): K.S.A. 15-201 names no pay -> never fabricate set_by or unpaid
    const ksThird = findPayAuthorityFallback(
      {
        state: 'KS',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        special_district_function: null,
        population: 900,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(ksThird).toBeNull();

    // NY school boards: law names no pay -> never emit
    const nySchool = findPayAuthorityFallback(
      {
        state: 'NY',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        population: 20000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(nySchool).toBeNull();

    // Landowner-only irrigation districts on hold -> never emit
    const caIrrigation = findPayAuthorityFallback(
      {
        state: 'CA',
        jurisdiction_kind: 'special_district',
        office_type_id: 'special-district-board',
        special_district_function: 'IRRIGATION',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(caIrrigation).toBeNull();

    // Placeholders, state offices, and party committee seats -> never emit
    expect(
      findPayAuthorityFallback(
        {
          state: 'WI',
          jurisdiction_kind: 'city',
          office_type_id: 'mayor',
          special_district_function: null,
          population: 10000,
          placeholder: true,
        },
        rules,
        NOW,
      ),
    ).toBeNull();
    expect(
      findPayAuthorityFallback(
        {
          state: 'WI',
          jurisdiction_kind: 'county',
          office_type_id: 'party-precinct-committee',
          special_district_function: null,
          population: 10000,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toBeNull();
  });

  it('removes false Maine school rule, narrows Illinois public water districts to 25, and structures verified figures', () => {
    const rules = loadPayAuthorityRules();
    expect(rules.some((r) => r.key === 'me-school-district')).toBe(false);

    const ilWater = rules.find((r) => r.key === 'il-special-district-water-supply');
    expect(ilWater).toBeDefined();
    expect(ilWater?.open_offices_answered).toBe(25);
    expect(ilWater?.name_pattern).toBe('public water district');
    expect(ilWater?.amount_cents).toBe(120_000);
    expect(ilWater?.period).toBe('year');

    // Matches a named Illinois Public Water District, refuses other water supply units.
    const matchedIl = findPayAuthorityStructuredPay(
      {
        state: 'IL',
        jurisdiction_kind: 'special_district',
        office_type_id: 'water-district-board',
        special_district_function: '91 - WATER SUPPLY',
        unit_name: 'Oakwood Public Water District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(matchedIl).toMatchObject({
      kind: 'max',
      amount_cents: 120_000,
      period: 'year',
      annual_cap_cents: 120_000,
    });
    const rejectedIl = findPayAuthorityStructuredPay(
      {
        state: 'IL',
        jurisdiction_kind: 'special_district',
        office_type_id: 'water-district-board',
        special_district_function: '91 - WATER SUPPLY',
        unit_name: 'Oakwood Water Commission',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(rejectedIl).toBeNull();

    // Verified official-text MO fire district cap and AZ fire unpaid rule emit structured pay.
    const moFire = findPayAuthorityStructuredPay(
      {
        state: 'MO',
        jurisdiction_kind: 'special_district',
        office_type_id: 'fire-district-board',
        special_district_function: '24 - LOCAL FIRE PROTECTION',
        unit_name: 'Fixture Fire Protection District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(moFire).toMatchObject({
      kind: 'max',
      amount_cents: 10_000,
      period: 'meeting',
      annual_cap_cents: 240_000,
    });

    const azFire = findPayAuthorityStructuredPay(
      {
        state: 'AZ',
        jurisdiction_kind: 'special_district',
        office_type_id: 'fire-district-board',
        special_district_function: '24 - LOCAL FIRE PROTECTION',
        unit_name: 'Fixture Fire District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(azFire?.kind).toBe('unpaid');

    const withStructuredNumbers = rules.filter(
      (r) => r.amount_cents != null || r.amount_min_cents != null,
    );
    expect(withStructuredNumbers.length).toBeGreaterThanOrEqual(55);

    // Newly promoted official-text structured unpaid and cap rules resolve cleanly.
    const nyLibrary = findPayAuthorityStructuredPay(
      {
        state: 'NY',
        jurisdiction_kind: 'special_district',
        office_type_id: 'library-board',
        special_district_function: '52 - LIBRARIES',
        unit_name: 'Fixture Public Library District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(nyLibrary?.kind).toBe('unpaid');
    expect(nyLibrary?.meta.rule_citation).toBe('Education Law 226(7)');

    const txHospital = findPayAuthorityStructuredPay(
      {
        state: 'TX',
        jurisdiction_kind: 'special_district',
        office_type_id: 'hospital-district-board',
        special_district_function: '36 - HOSPITALS',
        unit_name: 'Fixture Hospital District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(txHospital?.kind).toBe('unpaid');
    expect(txHospital?.meta.source_url).toBe(
      'https://tcss.legis.texas.gov/resources/HS/htm/HS.286.htm',
    );

    const txFire = findPayAuthorityStructuredPay(
      {
        state: 'TX',
        jurisdiction_kind: 'special_district',
        office_type_id: 'fire-district-board',
        special_district_function: '24 - LOCAL FIRE PROTECTION',
        unit_name: 'Fixture Emergency Services District No. 1',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(txFire).toMatchObject({
      kind: 'max',
      amount_cents: 720_000,
      period: 'year',
      annual_cap_cents: 720_000,
    });

    const txGroundwater = findPayAuthorityStructuredPay(
      {
        state: 'TX',
        jurisdiction_kind: 'special_district',
        office_type_id: 'special-district-other',
        special_district_function: '59 - NATURAL RESOURCES',
        unit_name: 'Fixture Groundwater Conservation District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(txGroundwater).toMatchObject({
      kind: 'max',
      amount_cents: 25_000,
      period: 'day',
      annual_cap_cents: 900_000,
    });

    const wyWater = findPayAuthorityStructuredPay(
      {
        state: 'WY',
        jurisdiction_kind: 'special_district',
        office_type_id: 'water-district-board',
        special_district_function: '91 - WATER SUPPLY',
        unit_name: 'Fixture Improvement and Service District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(wyWater?.kind).toBe('unpaid');
    expect(wyWater?.meta.rule_citation).toBe('W.S. 18-12-114(a)');

    const ohSchool = findPayAuthorityStructuredPay(
      {
        state: 'OH',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        unit_name: 'Fixture City School District',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(ohSchool).toMatchObject({
      kind: 'max',
      amount_cents: 12_500,
      period: 'meeting',
      annual_cap_cents: 500_000,
    });

    // End-to-end officePay resolution for a TX fire district using authority-rules cap.
    const txFireOffice: DraftOfficeForPay = {
      state: 'TX',
      source_key: 'tx-esd-fire',
      jurisdiction_key: 'census:480001',
      jurisdiction_kind: 'special_district',
      special_district_function: '24 - LOCAL FIRE PROTECTION',
      unit_name: 'Fixture Emergency Services District No. 1',
      population: null,
      office_type_id: 'fire-district-board',
      title: 'Commissioner',
      placeholder: false,
    };
    const resolvedTxFire = officePay({
      office: txFireOffice,
      template: [],
      county: null,
      inputs: { ...NO_PAY_INPUTS, authorityRules: rules },
      now: NOW,
    });
    expect(resolvedTxFire.columns.pay_max_cents).toBe(720_000);
    expect(resolvedTxFire.columns.pay_max_period).toBe('year');
    expect(resolvedTxFire.columns.pay_max_annual_cents).toBe(720_000);
  });
});

describe('pay decision stage classification and proposal exclusion', () => {
  it('distinguishes proposed committee drafts from adopted resolutions and paid salary lists', () => {
    expect(
      classifyPayDecisionStage(
        'Finance Committee minutes: committee proposes 2027-2030 Sheriff salary of $110,000, referred to the County Board.',
      ),
    ).toBe('proposed');
    expect(
      classifyPayDecisionStage(
        'Resolution 2026-20 adopted by the County Board establishing 2027 Sheriff salary at $101,771.20. Roll call: 18 ayes, 1 nay.',
      ),
    ).toBe('decided');
    expect(
      classifyPayDecisionStage(
        'Published annual salaries for fiscal year 2026 pursuant to SDCL 6-1-10: Sheriff $92,331.72.',
      ),
    ).toBe('paid');
    expect(isDisplayablePayStage('proposed')).toBe(false);
    expect(isDisplayablePayStage('decided')).toBe(true);
    expect(isDisplayablePayStage('paid')).toBe(true);
  });

  it('excludes pay_stage=proposed register rows from displayed office pay and pay years', () => {
    const office: DraftOfficeForPay = {
      state: 'WI',
      source_key: 'wi-fixture-sheriff',
      jurisdiction_key: 'census:550001',
      jurisdiction_kind: 'county',
      special_district_function: null,
      unit_name: 'Fixture County',
      population: 35000,
      office_type_id: 'sheriff',
      title: 'Fixture County Sheriff',
      placeholder: false,
    };

    const proposedOnly = officePay({
      office,
      template: [],
      county: null,
      inputs: {
        ...NO_PAY_INPUTS,
        register: [
          {
            register: 'wi-pay-notices',
            year: 2027,
            jurisdiction_key: 'census:550001',
            office_type_id: 'sheriff',
            title_contains: null,
            position: 'Sheriff',
            rows_reported: 1,
            pay: { kind: 'salary', amount_cents: 11_000_000, period: 'year' },
            benefits: null,
            pay_stage: 'proposed',
            source_url: 'https://wna.eclipping.org/fixture',
            quote: 'Committee proposes $110,000 for 2027 Sheriff',
            checked_at: NOW.toISOString(),
          },
        ],
      },
      now: NOW,
    });
    expect(proposedOnly.columns.pay_amount_cents).toBeNull();
    expect(proposedOnly.columns.pay_annual_cents).toBeNull();
    expect(proposedOnly.years).toEqual([]);

    const decided = officePay({
      office,
      template: [],
      county: null,
      inputs: {
        ...NO_PAY_INPUTS,
        register: [
          {
            register: 'wi-pay-notices',
            year: 2027,
            jurisdiction_key: 'census:550001',
            office_type_id: 'sheriff',
            title_contains: null,
            position: 'Sheriff',
            rows_reported: 1,
            pay: { kind: 'salary', amount_cents: 10_000_000, period: 'year' },
            benefits: null,
            pay_stage: 'decided',
            source_url: 'https://wna.eclipping.org/fixture',
            quote: 'Adopted Resolution 2026-10: Sheriff $100,000 in 2027',
            checked_at: NOW.toISOString(),
          },
        ],
      },
      now: NOW,
    });
    expect(decided.columns.pay_amount_cents).toBe(10_000_000);
    expect(decided.columns.pay_annual_cents).toBe(10_000_000);
    expect(decided.years).toHaveLength(1);
  });

  it('resolves newly promoted official-text statutory caps, unpaid rules, and MT soil board rule', () => {
    const rules = loadPayAuthorityRules();
    const summary = summarizePayAuthorityCoverage(rules);
    expect(summary.officialTextRules).toBeGreaterThanOrEqual(100);

    // CA school boards (EDC § 35120): up to $4,500/month ($54,000/yr)
    const caSchool = findPayAuthorityStructuredPay(
      {
        state: 'CA',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        population: 100_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(caSchool).toMatchObject({
      kind: 'max',
      amount_cents: 450_000,
      period: 'month',
      annual_cap_cents: 5_400_000,
    });

    // OK school boards (70 O.S. § 5-118(D)): up to $25/meeting, $1,200/yr
    const okSchool = findPayAuthorityStructuredPay(
      {
        state: 'OK',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        population: 25_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(okSchool).toMatchObject({
      kind: 'max',
      amount_cents: 2_500,
      period: 'meeting',
      annual_cap_cents: 120_000,
    });

    // CO school boards (C.R.S. § 22-32-104(6)): up to $150/day
    const coSchool = findPayAuthorityStructuredPay(
      {
        state: 'CO',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        population: 15_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(coSchool).toMatchObject({ kind: 'max', amount_cents: 15_000, period: 'day' });

    // WY county officers (W.S. 18-3-107(a)(i)(D)): capped at circuit court judge ($153,700/yr)
    const wyCounty = findPayAuthorityStructuredPay(
      {
        state: 'WY',
        jurisdiction_kind: 'county',
        office_type_id: 'sheriff',
        special_district_function: null,
        population: 30_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(wyCounty).toMatchObject({
      kind: 'max',
      amount_cents: 15_370_000,
      period: 'year',
      annual_cap_cents: 15_370_000,
    });

    // Newly verified unpaid-by-law rules (CA soil, WY fire, WY school, NM school, ID school)
    for (const sample of [
      {
        state: 'CA',
        jurisdiction_kind: 'special_district',
        office_type_id: 'soil-water-conservation-board',
        special_district_function: 'SOIL',
      },
      {
        state: 'WY',
        jurisdiction_kind: 'special_district',
        office_type_id: 'fire-district-board',
        special_district_function: 'LOCAL FIRE',
      },
      {
        state: 'WY',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
      },
      {
        state: 'NM',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
      },
      {
        state: 'ID',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
      },
    ]) {
      const res = findPayAuthorityStructuredPay(
        { ...sample, population: 10_000, placeholder: false },
        rules,
        NOW,
      );
      expect(res?.kind, `${sample.state}:${sample.jurisdiction_kind}`).toBe('unpaid');
    }

    // MT soil conservation district supervisors: MCA § 76-15-313(3) allows compensation on unanimous
    // board approval (only barred for regular meetings) -> must NOT emit structured unpaid ($0).
    const mtSoilStructured = findPayAuthorityStructuredPay(
      {
        state: 'MT',
        jurisdiction_kind: 'special_district',
        office_type_id: 'soil-water-conservation-board',
        special_district_function: 'SOIL',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(mtSoilStructured).toBeNull();
    const mtSoilFallback = findPayAuthorityFallback(
      {
        state: 'MT',
        jurisdiction_kind: 'special_district',
        office_type_id: 'soil-water-conservation-board',
        special_district_function: 'SOIL',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(mtSoilFallback?.set_by).toBe('district_board');

    // KY county officers uses the live KRS 64.5275 URL (not superseded statute id=48850).
    const kyCounty = rules.find((r) => r.key === 'ky-county-officers');
    expect(kyCounty?.verified).toBe('official_text');
    expect(kyCounty?.source_url).toBe(
      'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=23271',
    );
  });

  it('promotes fifty live-verified authority rules to official_text with statutory corrections', () => {
    const rules = loadPayAuthorityRules();
    const summary = summarizePayAuthorityCoverage(rules);
    expect(summary.officialTextRules).toBeGreaterThanOrEqual(194);

    // Structured multi-tier statutory caps verified verbatim on live .gov pages.
    expect(
      findPayAuthorityStructuredPay(
        {
          state: 'AL',
          jurisdiction_kind: 'school_district',
          office_type_id: 'school-board',
          special_district_function: null,
          population: 25_000,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toMatchObject({
      kind: 'max',
      amount_cents: 90_000,
      period: 'month',
      annual_cap_cents: 1_080_000,
    });

    expect(
      findPayAuthorityStructuredPay(
        {
          state: 'NE',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-board',
          special_district_function: 'ELECTRIC POWER',
          population: null,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toMatchObject({
      kind: 'max',
      amount_cents: 2_688_000,
      period: 'year',
      annual_cap_cents: 2_688_000,
    });

    expect(
      findPayAuthorityStructuredPay(
        {
          state: 'NV',
          jurisdiction_kind: 'special_district',
          office_type_id: 'special-district-board',
          special_district_function: 'OTHER MULTI',
          population: null,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toMatchObject({
      kind: 'max',
      amount_cents: 1_450_000,
      period: 'year',
      annual_cap_cents: 1_450_000,
    });

    // Statutory authority & URL corrections caught by live official-text inspection.
    const utCounty = findPayAuthorityFallback(
      {
        state: 'UT',
        jurisdiction_kind: 'county',
        office_type_id: 'sheriff',
        special_district_function: null,
        population: 50_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(utCounty?.set_by).toBe('county_board');
    expect(utCounty?.meta.rule_citation).toContain('17-66-401');
    expect(utCounty?.meta.confidence).toBe('medium');

    const wiSchool = findPayAuthorityFallback(
      {
        state: 'WI',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        population: 12_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(wiSchool?.set_by).toBe('voters');
    expect(wiSchool?.meta.confidence).toBe('medium');

    const maSchool = findPayAuthorityFallback(
      {
        state: 'MA',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        special_district_function: null,
        population: 20_000,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(maSchool?.set_by).toBe('governing_body');
    expect(
      findPayAuthorityStructuredPay(
        {
          state: 'MA',
          jurisdiction_kind: 'school_district',
          office_type_id: 'school-board',
          special_district_function: null,
          population: 20_000,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toBeNull();

    const njFire = findPayAuthorityFallback(
      {
        state: 'NJ',
        jurisdiction_kind: 'special_district',
        office_type_id: 'fire-district-board',
        special_district_function: 'LOCAL FIRE',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(njFire?.set_by).toBe('district_board');

    const sdSoil = findPayAuthorityFallback(
      {
        state: 'SD',
        jurisdiction_kind: 'special_district',
        office_type_id: 'soil-water-conservation-board',
        special_district_function: 'SOIL',
        population: null,
        placeholder: false,
      },
      rules,
      NOW,
    );
    expect(sdSoil?.set_by).toBe('district_board');

    // MD school boards: Educ. § 4-107(e) bars compensation unless set by county statute in Title 3;
    // never emit false school_board authority or fabricated $0 unpaid.
    const mdSchoolRule = rules.find((r) => r.key === 'md-school-district');
    expect(mdSchoolRule?.verified).toBe('official_text');
    expect(mdSchoolRule?.source_url).toBe(
      'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=ged&section=4-107',
    );
    expect(mdSchoolRule?.set_by).toBeNull();
    expect(
      findPayAuthorityFallback(
        {
          state: 'MD',
          jurisdiction_kind: 'school_district',
          office_type_id: 'school-board',
          special_district_function: null,
          population: 80_000,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toBeNull();
    expect(
      findPayAuthorityStructuredPay(
        {
          state: 'MD',
          jurisdiction_kind: 'school_district',
          office_type_id: 'school-board',
          special_district_function: null,
          population: 80_000,
          placeholder: false,
        },
        rules,
        NOW,
      ),
    ).toBeNull();

    // Rescued KY and LA official URLs (replacing mismatched statute IDs).
    expect(rules.find((r) => r.key === 'ky-city')?.source_url).toBe(
      'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=25172',
    );
    expect(rules.find((r) => r.key === 'la-county-board')?.source_url).toBe(
      'https://www.legis.la.gov/legis/Law.aspx?d=88699',
    );
    expect(rules.find((r) => r.key === 'la-county-officers')?.source_url).toBe(
      'https://www.legis.la.gov/legis/Law.aspx?d=78084',
    );

    // Newly promoted MI and CO local authority rules resolve with medium confidence.
    for (const sample of [
      {
        state: 'MI',
        jurisdiction_kind: 'city',
        office_type_id: 'mayor',
        expected: 'governing_body',
      },
      {
        state: 'MI',
        jurisdiction_kind: 'county',
        office_type_id: 'sheriff',
        expected: 'county_board',
      },
      {
        state: 'MI',
        jurisdiction_kind: 'county',
        office_type_id: 'county-commission',
        expected: 'county_board',
      },
      {
        state: 'CO',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        expected: 'governing_body',
      },
    ]) {
      const res = findPayAuthorityFallback(
        {
          state: sample.state,
          jurisdiction_kind: sample.jurisdiction_kind,
          office_type_id: sample.office_type_id,
          special_district_function: null,
          population: 25_000,
          placeholder: false,
        },
        rules,
        NOW,
      );
      expect(res?.set_by, `${sample.state}:${sample.office_type_id}`).toBe(sample.expected);
      expect(res?.meta.confidence, `${sample.state}:${sample.office_type_id}`).toBe('medium');
    }
  });
});
