import { describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { findPayAuthorityFallback, loadPayAuthorityRules } from './authority-rules.ts';
import { loadStatutePayFile, loadStatutePayFiles } from './data-files.ts';
import { citedParts } from './schema.ts';
import type { StatutePayRow } from './schema.ts';

const NOW = new Date('2026-12-31T12:00:00.000Z');

async function groundedRowsFor(state: string, keys: readonly string[]): Promise<StatutePayRow[]> {
  const file = await loadStatutePayFile(state);
  if (file === null) throw new Error(`Missing statute file for ${state}`);
  const checkedAt = NOW.toISOString();
  return file.entries
    .filter((entry) => keys.includes(entry.key))
    .map((entry) => {
      const grounded: StatutePayRow['grounded'] = {};
      for (const [part] of citedParts(entry)) {
        grounded[part] = { grounded: true, checked_at: checkedAt, reason: 'grounded' };
      }
      return { ...entry, state, grounded };
    });
}

describe('expanded statutory unpaid, per-diem, and cap rules across high-volume office kinds', () => {
  it('loads all 51 statute files with >= 425 validated entries', async () => {
    const all = await loadStatutePayFiles();
    let total = 0;
    for (const file of all.values()) {
      total += file.entries.length;
    }
    expect(total).toBeGreaterThanOrEqual(425);
  });

  it('applies PA precinct election-board $75-$200/day statutory bounds (25 P.S. § 2682.2) to county and Philadelphia judges/inspectors and PA unpaid school directors (24 P.S. § 3-321)', async () => {
    const statute = await groundedRowsFor('PA', [
      'pa-precinct-election-board-county',
      'pa-precinct-election-board-philadelphia',
      'pa-school-directors-unpaid',
    ]);
    expect(statute).toHaveLength(3);

    const countyJudge = officePay({
      office: {
        state: 'PA',
        source_key: 'pa-allegheny-judge-of-elections',
        jurisdiction_key: 'census:173701',
        jurisdiction_kind: 'county',
        special_district_function: null,
        unit_name: 'Allegheny County',
        population: 1_250_000,
        office_type_id: 'county-clerk',
        template_key: 'judge-of-elections',
        title: 'Allegheny County Judge of Elections',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute, authorityRules: [] },
      now: NOW,
    });
    expect(countyJudge.columns.pay_kind).toBeNull();
    expect(countyJudge.columns.pay_min_cents).toBe(7500);
    expect(countyJudge.columns.pay_min_period).toBe('day');
    expect(countyJudge.columns.pay_max_cents).toBe(20000);
    expect(countyJudge.columns.pay_max_period).toBe('day');
    expect(countyJudge.meta['pay_max_cents']?.confidence).toBe('medium');
    expect(countyJudge.meta['pay_min_cents']?.rule_citation).toContain('25 P.S. § 2682.2');

    const philaInspector = officePay({
      office: {
        state: 'PA',
        source_key: 'pa-phila-inspector',
        jurisdiction_key: 'census:173751',
        jurisdiction_kind: 'city',
        special_district_function: null,
        unit_name: 'Philadelphia city',
        population: 1_600_000,
        office_type_id: 'county-clerk',
        template_key: 'philadelphia-inspector-of-elections',
        title: 'Philadelphia Inspector of Elections',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute, authorityRules: [] },
      now: NOW,
    });
    expect(philaInspector.columns.pay_min_cents).toBe(7500);
    expect(philaInspector.columns.pay_max_cents).toBe(20000);

    // Unrelated county-clerk office must NOT receive election-board bounds.
    const prothonotary = officePay({
      office: {
        state: 'PA',
        source_key: 'pa-bucks-prothonotary',
        jurisdiction_key: 'census:173709',
        jurisdiction_kind: 'county',
        special_district_function: null,
        unit_name: 'Bucks County',
        population: 646_000,
        office_type_id: 'county-clerk',
        template_key: 'prothonotary',
        title: 'Bucks County Prothonotary',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute, authorityRules: [] },
      now: NOW,
    });
    expect(prothonotary.columns.pay_max_cents).toBeNull();
    expect(prothonotary.columns.pay_min_cents ?? null).toBeNull();

    const schoolDirector = officePay({
      office: {
        state: 'PA',
        source_key: 'pa-school-director',
        jurisdiction_key: 'census:175001',
        jurisdiction_kind: 'school_district',
        special_district_function: null,
        unit_name: 'Lower Merion School District',
        population: 63_000,
        office_type_id: 'school-board',
        template_key: 'school-directors',
        title: 'School Director',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute, authorityRules: [] },
      now: NOW,
    });
    expect(schoolDirector.columns.pay_kind).toBe('none');
    expect(schoolDirector.columns.pay_amount_cents).toBe(0);
    expect(schoolDirector.meta['pay_kind']?.source_url).toBe(
      'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1949/0/0014..HTM',
    );
    expect(schoolDirector.meta['pay_kind']?.quote).toContain('serve without pay');
    expect(schoolDirector.meta['pay_kind']?.confidence).toBe('medium');
  });

  it('applies verified statutory unpaid and per-diem/monthly caps in MT, OR, AZ, NE, KS, SC, MN, SD, and ID', async () => {
    const evalOffice = async (state: string, key: string, office: DraftOfficeForPay) => {
      const statute = await groundedRowsFor(state, [key]);
      expect(statute, `${state}:${key}`).toHaveLength(1);
      return officePay({
        office,
        template: [],
        county: null,
        inputs: { register: [], statute, authorityRules: [] },
        now: NOW,
      });
    };

    const mtSchool = await evalOffice('MT', 'mt-school-trustees-unpaid', {
      state: 'MT',
      source_key: 'mt-school',
      jurisdiction_key: 'census:270001',
      jurisdiction_kind: 'school_district',
      special_district_function: null,
      unit_name: 'Missoula County Public Schools',
      population: 75000,
      office_type_id: 'school-board',
      title: 'School Trustee',
      placeholder: false,
    });
    expect(mtSchool.columns.pay_kind).toBe('none');

    const orSchool = await evalOffice('OR', 'or-school-board-monthly-limit', {
      state: 'OR',
      source_key: 'or-school',
      jurisdiction_key: 'census:380001',
      jurisdiction_kind: 'school_district',
      special_district_function: null,
      unit_name: 'Portland Public Schools',
      population: 650000,
      office_type_id: 'school-board',
      title: 'School Board Director',
      placeholder: false,
    });
    expect(orSchool.columns.pay_max_cents).toBe(50000);
    expect(orSchool.columns.pay_max_period).toBe('month');
    expect(orSchool.columns.pay_max_annual_cents).toBe(600000);

    const azFire = await evalOffice('AZ', 'az-fire-district-board-unpaid', {
      state: 'AZ',
      source_key: 'az-fire',
      jurisdiction_key: 'census:030001',
      jurisdiction_kind: 'special_district',
      special_district_function: '24 - LOCAL FIRE PROTECTION',
      unit_name: 'Sedona Fire District',
      population: null,
      office_type_id: 'fire-district-board',
      title: 'Fire District Board Member',
      placeholder: false,
    });
    expect(azFire.columns.pay_kind).toBe('none');

    const azWater = await evalOffice('AZ', 'az-domestic-water-district-meeting-limit', {
      state: 'AZ',
      source_key: 'az-water',
      jurisdiction_key: 'census:030002',
      jurisdiction_kind: 'special_district',
      special_district_function: '91 - WATER SUPPLY UTILITY',
      unit_name: 'Pine Creek Domestic Water Improvement District',
      population: null,
      office_type_id: 'water-district-board',
      title: 'Water District Director',
      placeholder: false,
    });
    expect(azWater.columns.pay_max_cents).toBe(7500);
    expect(azWater.columns.pay_max_period).toBe('meeting');

    const neSchool = await evalOffice('NE', 'ne-school-board-unpaid', {
      state: 'NE',
      source_key: 'ne-school',
      jurisdiction_key: 'census:280001',
      jurisdiction_kind: 'school_district',
      special_district_function: null,
      unit_name: 'Lincoln Public Schools',
      population: 290000,
      office_type_id: 'school-board',
      title: 'School Board Member',
      placeholder: false,
    });
    expect(neSchool.columns.pay_kind).toBe('none');

    const ksSwcd = await evalOffice('KS', 'ks-conservation-district-supervisor-unpaid', {
      state: 'KS',
      source_key: 'ks-swcd',
      jurisdiction_key: 'census:170001',
      jurisdiction_kind: 'special_district',
      special_district_function: '88 - SOIL AND WATER CONSERVATION',
      unit_name: 'Douglas County Conservation District',
      population: null,
      office_type_id: 'soil-water-conservation-board',
      title: 'Conservation District Supervisor',
      placeholder: false,
    });
    expect(ksSwcd.columns.pay_kind).toBe('none');

    const scSwcd = await evalOffice('SC', 'sc-soil-water-commissioner-unpaid', {
      state: 'SC',
      source_key: 'sc-swcd',
      jurisdiction_key: 'census:410001',
      jurisdiction_kind: 'special_district',
      special_district_function: '88 - SOIL AND WATER CONSERVATION',
      unit_name: 'Richland Soil and Water Conservation District',
      population: null,
      office_type_id: 'soil-water-conservation-board',
      title: 'Conservation District Commissioner',
      placeholder: false,
    });
    expect(scSwcd.columns.pay_kind).toBe('none');

    const mnWatershed = await evalOffice('MN', 'mn-watershed-district-manager-maximum', {
      state: 'MN',
      source_key: 'mn-wd',
      jurisdiction_key: 'census:240001',
      jurisdiction_kind: 'special_district',
      special_district_function: '89 - DRAINAGE',
      unit_name: 'Minnehaha Creek Watershed District',
      population: null,
      office_type_id: 'water-district-board',
      title: 'Watershed District Manager',
      placeholder: false,
    });
    expect(mnWatershed.columns.pay_max_cents).toBe(12500);
    expect(mnWatershed.columns.pay_max_period).toBe('day');

    const sdWatershed = await evalOffice('SD', 'sd-watershed-district-manager-maximum', {
      state: 'SD',
      source_key: 'sd-wd',
      jurisdiction_key: 'census:420001',
      jurisdiction_kind: 'special_district',
      special_district_function: '89 - DRAINAGE',
      unit_name: 'Upper Big Sioux River Watershed District',
      population: null,
      office_type_id: 'water-district-board',
      title: 'Watershed District Manager',
      placeholder: false,
    });
    expect(sdWatershed.columns.pay_max_cents).toBe(6000);
    expect(sdWatershed.columns.pay_max_period).toBe('day');

    const idFire = await evalOffice('ID', 'id-fire-protection-district-daily-limit', {
      state: 'ID',
      source_key: 'id-fire',
      jurisdiction_key: 'census:130001',
      jurisdiction_kind: 'special_district',
      special_district_function: '24 - LOCAL FIRE PROTECTION',
      unit_name: 'Kootenai County Fire and Rescue',
      population: null,
      office_type_id: 'fire-district-board',
      title: 'Fire Protection District Commissioner',
      placeholder: false,
    });
    expect(idFire.columns.pay_max_cents).toBe(10000);
    expect(idFire.columns.pay_max_period).toBe('day');

    const idCemetery = await evalOffice('ID', 'id-cemetery-maintenance-district-daily-limit', {
      state: 'ID',
      source_key: 'id-cemetery',
      jurisdiction_key: 'census:130002',
      jurisdiction_kind: 'special_district',
      special_district_function: '03 - CEMETERIES',
      unit_name: 'Boise Valley Cemetery Maintenance District',
      population: null,
      office_type_id: 'special-district-other',
      title: 'Cemetery Commissioner',
      placeholder: false,
    });
    expect(idCemetery.columns.pay_max_cents).toBe(2500);
    expect(idCemetery.columns.pay_max_annual_cents).toBe(100000);

    const moFire = await evalOffice('MO', 'mo-fire-protection-district-directors-max', {
      state: 'MO',
      source_key: 'mo-fire',
      jurisdiction_key: 'census:260001',
      jurisdiction_kind: 'special_district',
      special_district_function: '24 - LOCAL FIRE PROTECTION',
      unit_name: 'Affton Fire Protection District',
      population: null,
      office_type_id: 'fire-district-board',
      title: 'Fire Protection District Director',
      placeholder: false,
    });
    expect(moFire.columns.pay_max_cents).toBe(10000);
    expect(moFire.columns.pay_max_period).toBe('meeting');

    const ilFire = await evalOffice('IL', 'il-fire-protection-district-trustees-max', {
      state: 'IL',
      source_key: 'il-fire',
      jurisdiction_key: 'census:140002',
      jurisdiction_kind: 'special_district',
      special_district_function: '24 - LOCAL FIRE PROTECTION',
      unit_name: 'Addison Fire Protection District',
      population: null,
      office_type_id: 'fire-district-board',
      title: 'Fire Protection District Trustee',
      placeholder: false,
    });
    expect(ilFire.columns.pay_max_annual_cents).toBe(200000);

    const ilPark = await evalOffice('IL', 'il-park-district-board-unpaid', {
      state: 'IL',
      source_key: 'il-park',
      jurisdiction_key: 'census:140003',
      jurisdiction_kind: 'special_district',
      special_district_function: '61 - PARKS AND RECREATION',
      unit_name: 'Naperville Park District',
      population: null,
      office_type_id: 'special-district-other',
      title: 'Park District Commissioner',
      placeholder: false,
    });
    expect(ilPark.columns.pay_kind).toBe('none');

    const ksWatershed = await evalOffice('KS', 'ks-watershed-district-directors-unpaid', {
      state: 'KS',
      source_key: 'ks-watershed',
      jurisdiction_key: 'census:170002',
      jurisdiction_kind: 'special_district',
      special_district_function: '89 - DRAINAGE',
      unit_name: 'Delaware Watershed Joint District No. 10',
      population: null,
      office_type_id: 'water-district-board',
      title: 'Watershed District Director',
      placeholder: false,
    });
    expect(ksWatershed.columns.pay_kind).toBe('none');

    const maHousing = await evalOffice('MA', 'ma-housing-authority-member-daily-limit', {
      state: 'MA',
      source_key: 'ma-housing',
      jurisdiction_key: 'census:220001',
      jurisdiction_kind: 'special_district',
      special_district_function: '50 - HOUSING AND COMMUNITY DEVELOPMENT',
      unit_name: 'Amherst Housing Authority',
      population: null,
      office_type_id: 'special-district-other',
      title: 'Housing Authority Member',
      placeholder: false,
    });
    expect(maHousing.columns.pay_max_cents).toBe(4000);
    expect(maHousing.columns.pay_max_period).toBe('day');

    const txHospital = await evalOffice('TX', 'tx-hospital-district-directors-unpaid', {
      state: 'TX',
      source_key: 'tx-hospital',
      jurisdiction_key: 'census:440001',
      jurisdiction_kind: 'special_district',
      special_district_function: '40 - HOSPITALS',
      unit_name: 'Somervell County Hospital District',
      population: null,
      office_type_id: 'hospital-district-board',
      title: 'Hospital District Director',
      placeholder: false,
    });
    expect(txHospital.columns.pay_kind).toBe('none');
  });

  it('verifies upgraded official_text authority rules resolve at medium confidence with exact official quotes', () => {
    const rules = loadPayAuthorityRules();
    const cases = [
      {
        state: 'KS',
        jurisdiction_kind: 'township',
        office_type_id: 'township-board',
        key: 'ks-township',
      },
      {
        state: 'KS',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        key: 'ks-school-district',
      },
      {
        state: 'NC',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        key: 'nc-school-district',
      },
      {
        state: 'NE',
        jurisdiction_kind: 'township',
        office_type_id: 'township-board',
        key: 'ne-township',
      },
      {
        state: 'OR',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        key: 'or-school-district',
      },
      {
        state: 'SD',
        jurisdiction_kind: 'school_district',
        office_type_id: 'school-board',
        key: 'sd-school-district',
      },
      {
        state: 'SD',
        jurisdiction_kind: 'township',
        office_type_id: 'township-board',
        key: 'sd-township',
      },
    ] as const;

    for (const c of cases) {
      const match = findPayAuthorityFallback(
        {
          state: c.state,
          jurisdiction_kind: c.jurisdiction_kind,
          office_type_id: c.office_type_id,
          special_district_function: null,
          population: 5000,
          placeholder: false,
        },
        rules,
        NOW,
      );
      expect(match?.rule.key, c.key).toBe(c.key);
      expect(match?.meta.confidence, c.key).toBe('medium');
      expect(match?.meta.quote, c.key).not.toBeNull();
    }
  });
});
