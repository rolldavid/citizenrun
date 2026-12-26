import { describe, expect, it } from 'vitest';
import type { ParsedListingRow } from '../census-gus.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import {
  GA_OPEN_PAY_TITLE_MAP,
  gaOpenPayExportUrl,
  normalizeGaSchoolOrgName,
  parseGaOpenPayCsv,
  resolveUniqueGaSchoolPid6,
  toGaOpenPayRegisterRecords,
} from './ga-open-pay.ts';

// Masked sample mirroring Open Georgia SalaryTravelDataExport (no header, 6 columns:
// name, title, salary, travel, organization, fiscal_year) with both single-quoted and double-quoted lines.
const MASKED_GA_CSV = [
  `'DOE, JANE A','MEMBER, BOARD OF EDUCATION','6000.00','312.50','ATKINSON COUNTY BOARD OF EDUCATION','2025'`,
  `'SMITH, JOHN B','MEMBER, BOARD OF EDUCATION','6000.00','250.00','ATKINSON COUNTY BOARD OF EDUCATION','2025'`,
  `'LEE, PAT C','MEMBER, BOARD OF EDUCATION','6000.00','400.00','ATKINSON COUNTY BOARD OF EDUCATION','2025'`,
  `'KIM, ALEX D','MEMBER, BOARD OF EDUCATION','6000.00','302.08','ATKINSON COUNTY BOARD OF EDUCATION','2025'`,
  `"TAYLOR, SAM E","MEMBER, BOARD OF EDUCATION","7200.00","1200.00","BIBB COUNTY BOARD OF EDUCATION","2025"`,
  `"JORDAN, RILEY F","MEMBER, BOARD OF EDUCATION","7200.00","900.00","BIBB COUNTY BOARD OF EDUCATION","2025"`,
  `"MORGAN, CASEY G","MEMBER, BOARD OF EDUCATION","7200.00","800.00","BIBB COUNTY BOARD OF EDUCATION","2025"`,
  `"CASEY, DANA H","MEMBER, BOARD OF EDUCATION","3600.00","200.00","BIBB COUNTY BOARD OF EDUCATION","2025"`,
  `"BROWN, CHRIS I","SUPERINTENDENT","185000.00","4200.00","BIBB COUNTY BOARD OF EDUCATION","2025"`,
  `'ONE, PERSON','MEMBER, BOARD OF EDUCATION','4500.00','100.00','APPLING COUNTY BOARD OF EDUCATION','2025'`,
  `'TWO, PERSON','MEMBER, BOARD OF EDUCATION','9250.00','100.00','APPLING COUNTY BOARD OF EDUCATION','2025'`,
  `'THREE, PERSON','MEMBER, BOARD OF EDUCATION','14000.00','100.00','APPLING COUNTY BOARD OF EDUCATION','2025'`,
].join('\n');

function gaSchoolRow(pid6: string, name: string, fipsCounty: string): ParsedListingRow {
  return {
    tab: 'School District',
    pid6,
    unit_name: name,
    unit_type: '5 - SCHOOL DISTRICT',
    title: null,
    city: null,
    state: 'GA',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: 25_000,
    population_source_year: 2020,
    fips_state: '13',
    fips_county: fipsCounty,
    fips_place: null,
    county_area_name: 'County',
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: '03',
    parent_pid6: null,
    parent_unit_name: null,
  };
}

describe('Georgia OpenPay school board reader', () => {
  it('extracts consensus school board member pay, omits varying ranges, and strips all employee names', () => {
    const parsed = parseGaOpenPayCsv(MASKED_GA_CSV, { fiscalYear: 2025 });

    expect(parsed.matchedMemberRows).toBe(11);
    expect(parsed.districts).toHaveLength(3);
    expect(parsed.districtsWithSharedAmount).toBe(2);

    const atkinson = parsed.districts.find((d) => d.organization.startsWith('ATKINSON'));
    expect(atkinson).toMatchObject({
      fiscalYear: 2025,
      memberRows: 4,
      paidRows: 4,
      sharedAmountCents: 600_000,
      sourceUrl: gaOpenPayExportUrl(2025),
    });

    const bibb = parsed.districts.find((d) => d.organization.startsWith('BIBB'));
    expect(bibb).toMatchObject({
      memberRows: 4,
      paidRows: 4,
      sharedAmountCents: 720_000,
    });

    // Appling has 3 distinct amounts -> no shared consensus amount.
    const appling = parsed.districts.find((d) => d.organization.startsWith('APPLING'));
    expect(appling?.sharedAmountCents).toBeNull();

    // Zero-PII guarantee: no employee name appears anywhere in parsed output.
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('DOE, JANE');
    expect(serialized).not.toContain('TAYLOR, SAM');
    expect(serialized).not.toContain('SUPERINTENDENT');
  });

  it('normalizes school board names and emits paid_cents register records for uniquely matched districts', () => {
    expect(normalizeGaSchoolOrgName('ATKINSON COUNTY BOARD OF EDUCATION')).toBe('atkinson');
    expect(normalizeGaSchoolOrgName('Atkinson County School District')).toBe('atkinson');

    const units = buildUnitIndex(
      [
        gaSchoolRow('130001', 'Atkinson County School District', '003'),
        gaSchoolRow('130002', 'Bibb County School District', '021'),
      ],
      'GA',
    );

    expect(resolveUniqueGaSchoolPid6('ATKINSON COUNTY BOARD OF EDUCATION', units)).toBe('130001');

    const parsed = parseGaOpenPayCsv(MASKED_GA_CSV, { fiscalYear: 2025 });
    const converted = toGaOpenPayRegisterRecords(parsed.districts, units);

    expect(converted.unmatched).toBe(0);
    // 2 consensus districts * 2 agreeing paid records each.
    expect(converted.records).toHaveLength(4);
    expect(converted.records[0]).toMatchObject({
      year: 2025,
      unit: { pid6: '130001' },
      position: 'Member, Board of Education',
      rate: null,
      paid_cents: 600_000,
    });
    expect(GA_OPEN_PAY_TITLE_MAP).toHaveLength(1);
  });
});
