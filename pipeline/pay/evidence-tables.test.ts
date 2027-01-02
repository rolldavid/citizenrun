import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  formatEvidenceQuote,
  isBoardAggregateForm,
  loadPayEvidenceTables,
  payEvidenceForState,
  selectEvidenceForOfficeSlug,
} from './evidence-tables.ts';
import { MO_2025_COUNTY_VALUATIONS, moCountyBasePay } from './mo-county-bases.ts';
import { sdCountyMinimumPay } from './sd-county-minimums.ts';
import { tnCountyMinimumPay } from './tn-county-minimums.ts';
import { officePay } from '../stages/expand/pay.ts';

const NOW_FY27 = new Date('2026-12-30T12:00:00.000Z');

describe('verified official pay evidence tables', () => {
  it('loads all 17 verified zero-PII tables with strict board-aggregate separation and precedence', () => {
    const index = loadPayEvidenceTables();
    expect(index.tables.length).toBe(17);
    expect(index.bySlug.size).toBeGreaterThan(11_400);
    expect(index.boardAggregatesBySlug.size).toBeGreaterThan(2_300);

    // TX 2026 County Salary Survey (2,153 offices: exact + normalized ranges).
    const txAndersonClerk = selectEvidenceForOfficeSlug(index, 'tx-anderson-county-clerk');
    expect(txAndersonClerk.pay).toMatchObject({
      table_id: 'tx-survey-2026',
      form: 'exact',
      amount_cents: 6_706_300,
      year: 2026,
    });
    const txAndrewsConstableEntries = index.bySlug.get('tx-andrews-county-constable') ?? [];
    expect(txAndrewsConstableEntries[0]).toMatchObject({
      table_id: 'tx-survey-2026',
      form: 'range',
      amount_cents: 8_228_200,
      max_amount_cents: 8_282_800,
      year: 2026,
    });

    // GA 2027 statutory county officer floors (770 offices from ACCG 2027 County Salary Guide).
    const gaApplingSheriff = selectEvidenceForOfficeSlug(index, 'ga-appling-county-sheriff');
    expect(gaApplingSheriff.pay).toBeNull();
    expect(gaApplingSheriff.min).toMatchObject({
      table_id: 'ga-floors-2027',
      form: 'minimum',
      amount_cents: 7_544_191,
      year: 2027,
    });

    // Every loaded single-person entry is non-aggregate, HTTPS, and free of personal contact data.
    for (const entries of index.bySlug.values()) {
      for (const entry of entries) {
        expect(isBoardAggregateForm(entry.form)).toBe(false);
        expect(entry.source_url.startsWith('https://')).toBe(true);
        expect(looksPersonal(entry.source)).toBe(false);
        expect(looksPersonal(entry.covers)).toBe(false);
      }
    }

    // Board totals (NJ governing bodies, IN boards) and board averages (NY board lines) NEVER
    // appear as single-person pay.
    const njAbsecon = selectEvidenceForOfficeSlug(index, 'nj-absecon-city-council-member-at-large');
    expect(njAbsecon.pay).toBeNull();
    expect(njAbsecon.boardAggregate).toMatchObject({
      form: 'body_total',
      amount_cents: 7_750_000,
      seats_counted: 8,
    });
    expect(njAbsecon.boardAggregate).not.toBeNull();
    if (njAbsecon.boardAggregate !== null) {
      expect(formatEvidenceQuote(njAbsecon.boardAggregate)).toContain('board total (8 seats)');
    }

    const nyAdams = selectEvidenceForOfficeSlug(index, 'ny-adams-town-council');
    expect(nyAdams.pay).toBeNull();
    expect(nyAdams.boardAggregate).toMatchObject({
      form: 'board_average',
      amount_cents: 208_600,
    });

    // MS cities 2025 exact single-person pay (excluding held rows).
    const msAberdeen = selectEvidenceForOfficeSlug(
      index,
      'ms-aberdeen-city-board-of-aldermen-or-council',
    );
    expect(msAberdeen.pay).toMatchObject({
      form: 'exact',
      amount_cents: 960_000,
      year: 2025,
    });

    // SD county survey exact pay takes precedence over SD statutory floor on the same slug.
    const sdAurora = selectEvidenceForOfficeSlug(index, 'sd-aurora-county-auditor');
    expect(sdAurora.pay).toMatchObject({
      form: 'exact',
      amount_cents: 5_194_526,
      year: 2025,
    });
    expect(sdAurora.min).toMatchObject({
      form: 'minimum',
      amount_cents: 3_382_500,
    });
  });

  it('resolves exact pay over floor in officePay and never emits board totals as single-person pay', () => {
    const index = loadPayEvidenceTables();
    const sdInputs = {
      register: [],
      statute: [],
      authorityRules: [],
      lawRules: [],
      evidenceTables: payEvidenceForState(index, 'SD'),
    };
    const sdOut = officePay({
      office: {
        state: 'SD',
        source_key: 'sd-aurora-county-auditor',
        jurisdiction_key: 'census:460001',
        jurisdiction_kind: 'county',
        special_district_function: null,
        unit_name: 'Aurora County',
        population: 2_752,
        office_type_id: 'county-clerk',
        title: 'Aurora County Auditor',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: sdInputs,
      now: NOW_FY27,
    });
    expect(sdOut.columns.pay_annual_cents).toBe(5_194_526);
    expect(sdOut.columns.pay_min_annual_cents).toBe(3_382_500);

    // NJ governing body total must NOT populate single-person pay_amount_cents.
    const njOut = officePay({
      office: {
        state: 'NJ',
        source_key: 'nj-absecon-city-council-member-at-large',
        jurisdiction_key: 'census:340001',
        jurisdiction_kind: 'city',
        special_district_function: null,
        unit_name: 'Absecon city',
        population: 9_000,
        office_type_id: 'city-council',
        title: 'Absecon city Council Member at Large',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: {
        register: [],
        statute: [],
        authorityRules: [],
        lawRules: [],
        evidenceTables: payEvidenceForState(index, 'NJ'),
      },
      now: NOW_FY27,
    });
    expect(njOut.columns.pay_amount_cents).toBeNull();
    expect(njOut.columns.pay_annual_cents).toBeNull();
  });
});

describe('recurring statutory county floors (TN, SD, MO 2027)', () => {
  it('computes Tennessee T.C.A. 8-24-102 FY2027 minimums across population classes', () => {
    const andersonAssessor = tnCountyMinimumPay(
      {
        state: 'TN',
        jurisdiction_kind: 'county',
        office_type_id: 'county-assessor',
        title: 'Anderson County Assessor of Property',
        population: 81_449,
        placeholder: false,
      },
      NOW_FY27,
    );
    expect(andersonAssessor).toMatchObject({
      fiscalYear: 2027,
      role: 'assessor',
      amount_cents: 11_774_900,
      period: 'year',
      annual_floor_cents: 11_774_900,
    });

    const smallMayor = tnCountyMinimumPay(
      {
        state: 'TN',
        jurisdiction_kind: 'county',
        office_type_id: 'county-executive',
        title: 'Hancock County Mayor',
        population: 6_662,
        placeholder: false,
      },
      NOW_FY27,
    );
    expect(smallMayor?.amount_cents).toBe(10_532_400);
  });

  it('computes South Dakota SDCL 7-7-9.1, 7-7-12, and 7-12-15 statutory minimums', () => {
    const sheriff = sdCountyMinimumPay(
      {
        state: 'SD',
        jurisdiction_kind: 'county',
        office_type_id: 'sheriff',
        title: 'Aurora County Sheriff',
        population: 2_752,
        placeholder: false,
      },
      NOW_FY27,
    );
    expect(sheriff).toMatchObject({
      statute: 'SDCL 7-12-15',
      amount_cents: 4_125_600,
    });

    const statesAttorney = sdCountyMinimumPay(
      {
        state: 'SD',
        jurisdiction_kind: 'county',
        office_type_id: 'district-attorney',
        title: "Minnehaha County State's Attorney",
        population: 12_500,
        placeholder: false,
      },
      NOW_FY27,
    );
    expect(statesAttorney).toMatchObject({
      statute: 'SDCL 7-7-12',
      amount_cents: 4_449_200,
    });
  });

  it('computes Missouri 2027 statutory county bases across all 95 non-charter counties', () => {
    expect(MO_2025_COUNTY_VALUATIONS.size).toBe(95);

    const adairClerk = moCountyBasePay(
      {
        state: 'MO',
        jurisdiction_kind: 'county',
        unit_name: 'Adair County',
        office_type_id: 'county-clerk',
        title: 'Adair County Clerk of the County Commission',
        placeholder: false,
      },
      NOW_FY27,
    );
    expect(adairClerk).toMatchObject({
      role: 'county_clerk',
      amount_cents: 6_910_000,
    });
    expect(adairClerk?.meta.source_url).toBe(
      'https://revisor.mo.gov/main/OneSection.aspx?section=51.281',
    );

    const adairPresiding = moCountyBasePay(
      {
        state: 'MO',
        jurisdiction_kind: 'county',
        unit_name: 'Adair County',
        office_type_id: 'county-commission',
        title: 'Adair County Presiding Commissioner',
        placeholder: false,
      },
      NOW_FY27,
    );
    expect(adairPresiding).toMatchObject({
      role: 'presiding_commissioner',
      amount_cents: 4_760_000,
    });
    expect(adairPresiding?.meta.quote).toContain('$2,000 depends on yearly training');
  });
});
