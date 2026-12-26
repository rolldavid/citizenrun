import { describe, expect, it } from 'vitest';
import {
  IN_GATEWAY_DOWNLOAD_URL,
  InGatewayForm100RError,
  InGatewayHeaderError,
  classifyForm1Office,
  normalizeInCountyName,
  normalizeInUnitName,
  parseInGatewayForm1Text,
  toInGatewayBudgetRegisterRecords,
} from './in-gateway-budgets.ts';

describe('classifyForm1Office (description-word matching)', () => {
  it('matches trustee, township board, council, and clerk-treasurer by wording without numeric codes', () => {
    expect(classifyForm1Office('Salary of Trustee', 'Township')).toBe('trustee');
    expect(classifyForm1Office('Township Trustee Compensation', 'Township')).toBe('trustee');
    expect(classifyForm1Office('Pay of Township Board', 'Township')).toBe('township_board');
    expect(classifyForm1Office('Township Board Members', 'Township')).toBe('township_board');
    expect(classifyForm1Office('Advisory Board Salaries', 'Township')).toBe('township_board');
    expect(classifyForm1Office('Common Council Salaries', 'City/Town')).toBe('council');
    expect(classifyForm1Office('Town Council Members', 'City/Town')).toBe('council');
    expect(classifyForm1Office('County Council Compensation', 'County')).toBe('council');
    expect(classifyForm1Office('Salary of Clerk-Treasurer', 'City/Town')).toBe('clerk_treasurer');
    expect(classifyForm1Office('Clerk Treasurer Pay', 'City/Town')).toBe('clerk_treasurer');
  });

  it('excludes benefits, deputies, staff, rent, supplies, and unrelated boards', () => {
    expect(classifyForm1Office('Trustee FICA and Medicare', 'Township')).toBeNull();
    expect(classifyForm1Office('Deputy Trustee Salary', 'Township')).toBeNull();
    expect(classifyForm1Office('Clerk to Trustee', 'Township')).toBeNull();
    expect(classifyForm1Office('Trustee Office Rent', 'Township')).toBeNull();
    expect(classifyForm1Office('Township Board Travel and Mileage', 'Township')).toBeNull();
    expect(classifyForm1Office('Deputy Clerk-Treasurer', 'City/Town')).toBeNull();
    expect(classifyForm1Office('Council Attorney Fees', 'City/Town')).toBeNull();
    expect(classifyForm1Office('Library Board Trustee Stipend', 'Library')).toBeNull();
  });
});

describe('parseInGatewayForm1Text', () => {
  it('sums split lines across funds per unit+office, preserves budget year & basis, and NEVER divides board totals', () => {
    const tsv = [
      'Budget Year\tCounty Name\tUnit Type\tUnit Name\tFund Name\tObject Code\tLine Description\tAdopted Budget',
      '2026\tMarion\tTownship\tCenter Township\tTownship Fund\t11100\tSalary of Trustee\t$14,000.00',
      '2026\tMarion\tTownship\tCenter Township\tTownship Assistance\t11999\tSalary of Trustee\t$6,000.00',
      '2026\tMarion\tTownship\tCenter Township\tTownship Fund\t11200\tPay of Township Board\t$4,500.00',
      '2026\tMarion\tTownship\tCenter Township\tFire Fighting\t11201\tTownship Board Compensation\t$1,500.00',
      '2026\tMarion\tTownship\tCenter Township\tTownship Fund\t12100\tTrustee FICA\t$1,530.00',
      '2026\tWayne\tTownship\tCenter Township\tTownship Fund\t11100\tSalary of Trustee\t$12,500.00',
      '2026\tWayne\tTownship\tCenter Township\tTownship Fund\t11200\tPay of Township Board\t$0.00',
      '2026\tHamilton\tCity/Town\tNoblesville\tGeneral Fund\t11105\tCommon Council\t$99,000.00',
      '2026\tHamilton\tCity/Town\tCicero\tGeneral Fund\t11106\tSalary of Clerk-Treasurer\t$52,000.00',
      '2026\tHamilton\tCity/Town\tCicero\tWater Utility\t11107\tClerk-Treasurer Pay\t$13,000.00',
    ].join('\n');

    const result = parseInGatewayForm1Text(tsv);

    expect(result.matchedLines).toBe(8);
    expect(result.skippedZeroOrNegative).toBe(1);
    expect(result.skippedUnmatched).toBe(1);
    expect(result.records).toHaveLength(5);

    // Marion Center Township Trustee: $14,000 + $6,000 = $20,000 across 2 funds.
    const marionTrustee = result.records.find(
      (r) => r.county === 'Marion' && r.office === 'trustee',
    );
    expect(marionTrustee).toMatchObject({
      budgetYear: 2026,
      county: 'Marion',
      unitName: 'Center Township',
      unitKind: 'township',
      office: 'trustee',
      basis: 'budgeted_line_total',
      isBodyTotal: false,
      amountDollars: 20_000,
      amountCents: 2_000_000,
      fundCount: 2,
      lineCount: 2,
      sourceUrl: IN_GATEWAY_DOWNLOAD_URL,
    });

    // Marion Center Township Board: $4,500 + $1,500 = $6,000 total (NEVER divided by 3 or 5!).
    const marionBoard = result.records.find(
      (r) => r.county === 'Marion' && r.office === 'township_board',
    );
    expect(marionBoard).toMatchObject({
      budgetYear: 2026,
      office: 'township_board',
      basis: 'budgeted_line_total',
      isBodyTotal: true,
      amountDollars: 6_000,
      amountCents: 600_000,
      fundCount: 2,
    });
    expect(marionBoard?.quote).toContain('2026');
    expect(marionBoard?.quote).toContain('budgeted board total');

    // Same township name ("Center Township") in Wayne County is kept separate from Marion County.
    const wayneTrustee = result.records.find((r) => r.county === 'Wayne' && r.office === 'trustee');
    expect(wayneTrustee?.amountDollars).toBe(12_500);

    // Noblesville Common Council: $99,000 body total, never divided by seat count.
    const noblesvilleCouncil = result.records.find((r) => r.unitName === 'Noblesville');
    expect(noblesvilleCouncil).toMatchObject({
      office: 'council',
      basis: 'budgeted_line_total',
      isBodyTotal: true,
      amountDollars: 99_000,
    });

    // Cicero Clerk-Treasurer: $52,000 + $13,000 = $65,000 summed across General + Water Utility funds.
    const ciceroCt = result.records.find((r) => r.unitName === 'Cicero');
    expect(ciceroCt).toMatchObject({
      office: 'clerk_treasurer',
      basis: 'budgeted_line_total',
      isBodyTotal: false,
      amountDollars: 65_000,
      fundCount: 2,
    });
  });

  it('supports CSV input and drops rows carrying contact data', () => {
    const csv = [
      'County,Unit Name,Unit Type,Fund Name,Line Description,Budget Estimate',
      'Boone,Eagle Township,Township,General,Salary of Trustee,"$18,500"',
      'Boone,Worth Township,Township,General,Trustee 317-555-0199,"$12,000"',
    ].join('\n');

    const result = parseInGatewayForm1Text(csv, { budgetYear: 2026 });
    expect(result.droppedContact).toBe(1);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.unitName).toBe('Eagle Township');
    expect(result.records[0]?.amountDollars).toBe(18_500);
  });

  it('refuses Form 100R employee compensation files', () => {
    const form100R = [
      'Year,County,Unit Name,First Name,Last Name,Job Title,Total Compensation',
      '2026,Marion,Center Township,Jane,Doe,Trustee,20000',
    ].join('\n');

    expect(() => parseInGatewayForm1Text(form100R)).toThrow(InGatewayForm100RError);
  });

  it('throws InGatewayHeaderError when required Form 1 headers are missing', () => {
    expect(() => parseInGatewayForm1Text('County,Unit Name\nMarion,Center')).toThrow(
      InGatewayHeaderError,
    );
  });

  it('auto-detects pipe-delimited Form 1 exports, normalizes Indiana unit names, and classifies county officers', () => {
    const piped = [
      'Budget Year|County Name|Unit Type|Unit Name|Fund Name|Line Description|Adopted Budget',
      '2026|La Porte|City/Town|WESTVILLE CIVIL TOWN|General|Salary of Clerk-Treasurer|48000',
      '2026|De Kalb|Township|UNION TOWNSHIP|Township|Salary of Trustee|16500',
      '2026|Saint Joseph|County|ST JOSEPH COUNTY|General|Elected Assessor|89500',
      '2026|Saint Joseph|County|ST JOSEPH COUNTY|General|County Sheriff|124000',
      '2026|Marion|City/Town|LAWRENCE CIVIL CITY|General|Mayor Salary|112000',
    ].join('\n');

    const parsed = parseInGatewayForm1Text(piped);
    expect(parsed.records).toHaveLength(5);

    expect(normalizeInCountyName('La Porte')).toBe('LaPorte');
    expect(normalizeInCountyName('De Kalb')).toBe('DeKalb');
    expect(normalizeInCountyName('Saint Joseph')).toBe('St. Joseph');
    expect(normalizeInUnitName('WESTVILLE CIVIL TOWN', 'city')).toBe('WESTVILLE');
    expect(normalizeInUnitName('UNION TOWNSHIP', 'township')).toBe('Township of UNION');

    const reg = toInGatewayBudgetRegisterRecords(parsed.records);
    expect(reg).toHaveLength(5);
    expect(reg.find((r) => r.position === 'Clerk-Treasurer')?.unit).toEqual({
      name: 'WESTVILLE',
      county: 'LaPorte',
      kind: 'city',
    });
    expect(reg.find((r) => r.position === 'Township Trustee')?.unit).toEqual({
      name: 'Township of UNION',
      county: 'DeKalb',
      kind: 'township',
    });
    expect(reg.find((r) => r.position === 'County Assessor')?.rate?.amount_cents).toBe(8_950_000);
    expect(reg.find((r) => r.position === 'County Sheriff')?.rate?.amount_cents).toBe(12_400_000);
    expect(reg.find((r) => r.position === 'Mayor')?.rate?.amount_cents).toBe(11_200_000);
  });
});
