import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { toTempFile } from '../lib/zip.ts';
import { GOV_FINANCE_ITEMS } from '../stages/base/finance-items.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { GovFinanceLayoutError } from './gov-finance.ts';
import {
  CORE_EXPENDITURE_FUNCTIONS,
  EXPENDITURE_FUNCTIONS,
  REMAINING_EXPENDITURE_FUNCTIONS,
  classifyFinanceItem,
  extractReportedFinanceFacts,
  isFlagImputed,
  isFlagReported,
  readDetailedItemLines,
  reconcileUnitExpenditure,
  sumUnitFinanceDetail,
  sumUnitFinanceDetailZip,
  unitIncomeTaxBucket,
} from './gov-finance-detail.ts';

const DE_FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'gov-finance',
  '2022-individual-unit-file-de.zip',
);

const body = (text: string) => Readable.from([Buffer.from(text)]);

/** Formats a 32-char (or 33-char with 2-char flag) Census Individual Unit File line. */
const rec = (id: string, item: string, amount: number, flag = 'R', year = 2022): string =>
  `${id}${item}${String(amount).padStart(12)}${String(year)}${flag}`;

describe('gov-finance-detail: complete item classification', () => {
  it('classifies every single one of the 211 item codes in GOV_FINANCE_ITEMS', () => {
    const unclassified = Object.keys(GOV_FINANCE_ITEMS).filter(
      (code) => classifyFinanceItem(code) === null,
    );
    expect(unclassified).toEqual([]);
    expect(Object.keys(CORE_EXPENDITURE_FUNCTIONS)).toHaveLength(24);
    expect(Object.keys(REMAINING_EXPENDITURE_FUNCTIONS)).toHaveLength(14);
    expect(Object.keys(EXPENDITURE_FUNCTIONS)).toHaveLength(38);
  });

  it('classifies Chart 5.A G and K capital outlay codes and rejects unknown codes', () => {
    expect(classifyFinanceItem('G62')).toEqual({
      category: 'direct_function',
      fn: EXPENDITURE_FUNCTIONS['62'],
      object: 'capital',
    });
    expect(classifyFinanceItem('K89')).toEqual({
      category: 'direct_function',
      fn: EXPENDITURE_FUNCTIONS['89'],
      object: 'capital',
    });
    expect(classifyFinanceItem('Z99')).toBeNull();
    expect(classifyFinanceItem('E99')).toBeNull();
  });

  it('distinguishes reported (R) and imputed (I) flags accurately', () => {
    expect(isFlagReported('R')).toBe(true);
    expect(isFlagReported('RR')).toBe(true);
    expect(isFlagImputed('R')).toBe(false);
    expect(isFlagImputed('I')).toBe(true);
    expect(isFlagImputed('RI')).toBe(true);
    expect(isFlagImputed('IR')).toBe(true);
    expect(isFlagReported('I')).toBe(false);
    expect(isFlagReported(' ')).toBe(false);
  });
});

describe('gov-finance-detail: saved Delaware 2022 fixture', () => {
  it('parses all expenditure, tax, aid, and debt buckets and filters imputed units cleanly', async () => {
    const bytes = (await readSavedSample(DE_FIXTURE)).bytes;
    const temp = await toTempFile(Readable.from([Buffer.from(bytes)]), '.zip');
    let result;
    try {
      result = await sumUnitFinanceDetailZip(temp.path);
    } finally {
      await temp.remove();
    }

    expect(result.lines).toBe(55);
    expect(result.unlisted).toBe(0);
    expect(result.unknownCodes).toEqual([]);
    // State of DE (3 lines) + Caesar Rodney School District (15 lines) = 18 reported lines;
    // Kent County (34) + Farmington Town (2) + Hartly Tax Ditch (1) = 37 imputed lines.
    expect(result.reportedLines).toBe(18);
    expect(result.imputedLines).toBe(37);

    const de = result.units.get('10');
    expect(de).toBeDefined();

    // Caesar Rodney School District (105001101855): all 15 lines are reported ('R').
    const caesar = de?.get('101855');
    expect(caesar).toBeDefined();
    if (caesar === undefined) throw new Error('expected Caesar Rodney');
    expect(caesar.hasImputedItems).toBe(false);
    expect(caesar.functions.get('12')).toMatchObject({
      code: '12',
      key: 'dependent_schools',
      isRemaining: true,
      currentThousands: 135_903,
      capitalThousands: 8_769,
      amountThousands: 144_672,
      amountCents: 14_467_200_000,
      imputed: false,
      itemCodes: ['E12', 'F12'],
    });
    expect(caesar.interest).toMatchObject({ amountThousands: 716, imputed: false });
    expect(caesar.intergovernmentalExpenditure).toMatchObject({
      amountThousands: 4_239,
      imputed: false,
    });
    expect(caesar.expenditureSummary).toEqual({
      functionsTotalThousands: 144_672,
      interestThousands: 716,
      assistanceThousands: 0,
      insuranceBenefitsThousands: 0,
      directTotalThousands: 145_388,
      intergovernmentalThousands: 4_239,
      totalExpenditureThousands: 149_627,
    });
    expect(reconcileUnitExpenditure(caesar)).toEqual({
      directMatches: true,
      totalMatches: true,
      functionsSumThousands: 144_672,
      directSumThousands: 145_388,
      totalSumThousands: 149_627,
    });
    expect(caesar.taxes.get('property')).toMatchObject({
      amountThousands: 17_765,
      imputed: false,
      itemCodes: ['T01'],
    });
    expect(caesar.aid.get('federal_aid')).toMatchObject({
      amountThousands: 10_239,
      imputed: false,
    });
    expect(caesar.aid.get('state_aid')).toMatchObject({ amountThousands: 115_558, imputed: false });
    expect(caesar.aid.get('local_transfers')).toMatchObject({
      amountThousands: 2_668,
      imputed: false,
    });
    expect(caesar.debt.longTermEndOfFy).toMatchObject({ amountThousands: 38_375, imputed: false });
    expect(
      (caesar.debt.longTermBeginning?.amountThousands ?? 0) +
        (caesar.debt.longTermIssued?.amountThousands ?? 0) -
        (caesar.debt.longTermRetired?.amountThousands ?? 0),
    ).toBe(38_375);

    // Reported facts for Caesar Rodney include spending, interest, IG, property tax, 3 aids, LT debt.
    const caesarFacts = extractReportedFinanceFacts(caesar);
    expect(caesarFacts.map((f) => `${f.kind}:${f.code}:${String(f.amountThousands)}`)).toEqual([
      'spending_function:12:144672',
      'interest:I:716',
      'intergovernmental_expenditure:IG:4239',
      'tax:property:17765',
      'aid:federal_aid:10239',
      'aid:state_aid:115558',
      'aid:local_transfers:2668',
      'debt:49U:38375',
    ]);
    // Option excludeSchoolDistricts omits type 5 units cleanly (when F-33 is preferred).
    expect(extractReportedFinanceFacts(caesar, { excludeSchoolDistricts: true })).toEqual([]);

    // Kent County (101001124143): all 34 lines carry flag 'I' (imputed).
    const kent = de?.get('124143');
    expect(kent).toBeDefined();
    if (kent === undefined) throw new Error('expected Kent County');
    expect(kent.hasImputedItems).toBe(true);
    expect(kent.expenditureSummary.directTotalThousands).toBe(91_020);
    expect(reconcileUnitExpenditure(kent).totalMatches).toBe(true);
    // CRITICAL: Imputed rows are NEVER emitted as reported facts.
    expect(extractReportedFinanceFacts(kent)).toEqual([]);

    // Farmington Town and Hartly Tax Ditch are also imputed -> zero reported facts.
    const farmington = de?.get('101812');
    const hartly = de?.get('101829');
    expect(farmington === undefined ? null : extractReportedFinanceFacts(farmington)).toEqual([]);
    expect(hartly === undefined ? null : extractReportedFinanceFacts(hartly)).toEqual([]);

    // State of Delaware (type 0) is excluded by default and included only with includeState: true.
    const state = de?.get('227523');
    expect(state === undefined ? null : extractReportedFinanceFacts(state)).toEqual([]);
    expect(
      state === undefined
        ? null
        : extractReportedFinanceFacts(state, { includeState: true }).map((f) => f.code),
    ).toEqual(['27', 'IG']);
  });
});

describe('gov-finance-detail: remaining functions, taxes, aid, debt, and mixed R/I tainting', () => {
  it('sums all remaining spending functions, taxes by kind, aid, and debt with exact reconciliation', async () => {
    const id = '172016000001'; // Illinois municipality (type 2)
    const lines = [
      // Core function: police (E + F + G)
      rec(id, 'E62', 12_000, 'R'),
      rec(id, 'F62', 1_500, 'R'),
      rec(id, 'G62', 250, 'R'),
      // Remaining functions: 89 (other general), 03 (commercial), 94 (transit), 93 (gas),
      // 12 (dependent schools), 77 (welfare insts), 45 (toll highways), 90 (liquor),
      // 16 (higher ed aux), 18 (higher ed)
      rec(id, 'E89', 4_000, 'R'),
      rec(id, 'F89', 500, 'R'),
      rec(id, 'E03', 300, 'R'),
      rec(id, 'E94', 2_200, 'R'),
      rec(id, 'F94', 800, 'R'),
      rec(id, 'E93', 600, 'R'),
      rec(id, 'E12', 900, 'R'),
      rec(id, 'E77', 450, 'R'),
      rec(id, 'E45', 350, 'R'),
      rec(id, 'E90', 120, 'R'),
      rec(id, 'E16', 80, 'R'),
      rec(id, 'E18', 150, 'R'),
      // Interest, assistance, insurance benefits, intergovernmental expenditure
      rec(id, 'I89', 700, 'R'),
      rec(id, 'I94', 100, 'R'),
      rec(id, 'J19', 200, 'R'),
      rec(id, 'Y05', 300, 'R'),
      rec(id, 'M44', 1_100, 'R'),
      // Taxes by kind: property, general sales, selective sales, individual & corp income, license, other
      rec(id, 'T01', 15_000, 'R'),
      rec(id, 'T09', 8_500, 'R'),
      rec(id, 'T13', 1_200, 'R'),
      rec(id, 'T15', 800, 'R'),
      rec(id, 'T40', 3_000, 'R'),
      rec(id, 'T41', 1_000, 'R'),
      rec(id, 'T24', 450, 'R'),
      rec(id, 'T28', 250, 'R'),
      rec(id, 'T51', 180, 'R'),
      rec(id, 'T99', 120, 'R'),
      // Intergovernmental aid: federal, state, local
      rec(id, 'B46', 2_100, 'R'),
      rec(id, 'B89', 900, 'R'),
      rec(id, 'C89', 6_400, 'R'),
      rec(id, 'D30', 550, 'R'),
      // Long-term & short-term debt outstanding
      rec(id, '49U', 42_000, 'R'),
      rec(id, '64V', 3_500, 'R'),
    ];

    const result = await sumUnitFinanceDetail(
      readDetailedItemLines(body(lines.join('\r\n'))),
      null,
    );
    expect(result.unknownCodes).toEqual([]);
    const unit = result.units.get('17')?.get('000001');
    expect(unit).toBeDefined();
    if (unit === undefined) throw new Error('expected unit');

    // Verify exact function sums and remaining flag
    expect(unit.functions.get('62')).toMatchObject({
      currentThousands: 12_000,
      capitalThousands: 1_750,
      amountThousands: 13_750,
      isRemaining: false,
    });
    expect(unit.functions.get('89')).toMatchObject({
      key: 'other_general_government',
      label: 'other',
      amountThousands: 4_500,
      isRemaining: true,
    });
    expect(unit.functions.get('94')).toMatchObject({
      key: 'transit_utilities',
      amountThousands: 3_000,
      isRemaining: true,
    });
    for (const code of ['89', '03', '94', '93', '12', '77', '45', '90', '16', '18']) {
      expect(unit.functions.get(code)?.isRemaining).toBe(true);
    }

    // Exact expenditure reconciliation
    const expectedFunctions = 13_750 + 4_500 + 300 + 3_000 + 600 + 900 + 450 + 350 + 120 + 80 + 150;
    expect(unit.expenditureSummary).toEqual({
      functionsTotalThousands: expectedFunctions,
      interestThousands: 800,
      assistanceThousands: 200,
      insuranceBenefitsThousands: 300,
      directTotalThousands: expectedFunctions + 1_300,
      intergovernmentalThousands: 1_100,
      totalExpenditureThousands: expectedFunctions + 2_400,
    });
    expect(reconcileUnitExpenditure(unit)).toEqual({
      directMatches: true,
      totalMatches: true,
      functionsSumThousands: expectedFunctions,
      directSumThousands: expectedFunctions + 1_300,
      totalSumThousands: expectedFunctions + 2_400,
    });

    // Taxes by kind
    expect(unit.taxes.get('property')?.amountThousands).toBe(15_000);
    expect(unit.taxes.get('general_sales')?.amountThousands).toBe(8_500);
    expect(unit.taxes.get('selective_sales')?.amountThousands).toBe(2_000);
    expect(unit.taxes.get('individual_income')?.amountThousands).toBe(3_000);
    expect(unit.taxes.get('corporate_income')?.amountThousands).toBe(1_000);
    expect(unitIncomeTaxBucket(unit)).toMatchObject({
      amountThousands: 4_000,
      imputed: false,
      itemCodes: ['T40', 'T41'],
    });
    expect(unit.taxes.get('license')?.amountThousands).toBe(700);
    expect(unit.taxes.get('other_tax')?.amountThousands).toBe(300);
    expect(unit.totalTaxesThousands).toBe(30_500);

    // Aid by source
    expect(unit.aid.get('federal_aid')?.amountThousands).toBe(3_000);
    expect(unit.aid.get('state_aid')?.amountThousands).toBe(6_400);
    expect(unit.aid.get('local_transfers')?.amountThousands).toBe(550);
    expect(unit.totalAidThousands).toBe(9_950);

    // Debt outstanding
    expect(unit.debt.longTermEndOfFy?.amountThousands).toBe(42_000);
    expect(unit.debt.shortTermEndOfFy?.amountThousands).toBe(3_500);
    expect(unit.debt.totalOutstandingThousands).toBe(45_500);
    expect(unit.debt.totalOutstandingCents).toBe(4_550_000_000);
    expect(unit.debt.totalOutstandingImputed).toBe(false);

    // remainingFunctionsOnly filter returns only the 10 remaining spending functions (plus taxes/aid/debt)
    const remainingFacts = extractReportedFinanceFacts(unit, { remainingFunctionsOnly: true });
    const spendingCodes = remainingFacts
      .filter((f) => f.kind === 'spending_function')
      .map((f) => f.code)
      .sort();
    expect(spendingCodes).toEqual(['03', '12', '16', '18', '45', '77', '89', '90', '93', '94']);
  });

  it('taints a bucket when any contributing line is imputed (I) and drops negative net sums', async () => {
    const id = '172016000002';
    const lines = [
      // Mixed R + I for police (62) -> bucket MUST be marked imputed and excluded from reported facts
      rec(id, 'E62', 5_000, 'R'),
      rec(id, 'F62', 1_000, 'I'),
      // Pure R for fire (24) -> emitted
      rec(id, 'E24', 3_000, 'R'),
      rec(id, 'F24', 500, 'RR'),
      // Net negative sum for highways (44) -> dropped from reported facts
      rec(id, 'E44', 100, 'R'),
      rec(id, 'F44', -250, 'R'),
      // Mixed R + RI for selective sales -> tainted
      rec(id, 'T13', 400, 'R'),
      rec(id, 'T15', 100, 'RI'),
      // Pure R property tax -> emitted
      rec(id, 'T01', 9_000, 'R'),
      // Imputed short-term debt, reported long-term debt
      rec(id, '49U', 2_000, 'R'),
      rec(id, '64V', 300, 'I'),
    ];

    const result = await sumUnitFinanceDetail(readDetailedItemLines(body(lines.join('\n'))), null);
    const unit = result.units.get('17')?.get('000002');
    expect(unit).toBeDefined();
    if (unit === undefined) throw new Error('expected unit');

    expect(unit.hasImputedItems).toBe(true);
    expect(unit.functions.get('62')?.imputed).toBe(true);
    expect(unit.functions.get('24')).toMatchObject({ amountThousands: 3_500, imputed: false });
    expect(unit.functions.get('44')).toMatchObject({ amountThousands: -150, imputed: false });
    expect(unit.taxes.get('selective_sales')?.imputed).toBe(true);
    expect(unit.debt.totalOutstandingImputed).toBe(true);

    const facts = extractReportedFinanceFacts(unit);
    expect(facts.map((f) => `${f.kind}:${f.code}:${String(f.amountThousands)}`)).toEqual([
      'spending_function:24:3500',
      'tax:property:9000',
      'debt:49U:2000',
    ]);
  });

  it('rejects malformed lines with GovFinanceLayoutError and skips unlisted unit IDs', async () => {
    const readAll = async (text: string) => {
      const out = [];
      for await (const line of readDetailedItemLines(body(text))) out.push(line);
      return out;
    };
    await expect(readAll('172016000001E62 123')).rejects.toBeInstanceOf(GovFinanceLayoutError);
    await expect(readAll(rec('172016000001', 'E62', 100, '1'))).rejects.toBeInstanceOf(
      GovFinanceLayoutError,
    );

    const listed = new Set(['172016000001']);
    const result = await sumUnitFinanceDetail(
      readDetailedItemLines(
        body([rec('172016000001', 'E62', 50, 'R'), rec('172016000099', 'E62', 99, 'R')].join('\n')),
      ),
      listed,
    );
    expect(result.unlisted).toBe(1);
    expect(result.units.get('17')?.has('000099')).toBe(false);
    expect(result.units.get('17')?.get('000001')?.functions.get('62')?.amountThousands).toBe(50);
  });
});
