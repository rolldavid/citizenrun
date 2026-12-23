import { describe, expect, it } from 'vitest';
import {
  WV_COUNTY_GEOIDS,
  classifyWvCountyValuation,
  parseWvAssessedValuationsPdfText,
} from './wv-county-classes.ts';

/** Builds a synthetic two-page WV All Property valuations PDF text fixture covering all 55 counties. */
function syntheticWvReportText(opts: { badTotal?: boolean; dropLast?: boolean } = {}): string {
  const names = Object.keys(WV_COUNTY_GEOIDS).sort();
  const included = opts.dropLast ? names.slice(0, -1) : names;
  const half = 30;
  const pageHeader = [
    '2026 TAX YEAR',
    '2026-2027 FISCAL YEAR',
    'WEST VIRGINIA TAX DIVISION',
    'PROPERTY TAX',
    'CLASS III CLASS IV TOTAL TOTAL TOTAL TOTAL TOTAL',
    'DISTRICT MUNICIPALITY DISTRICT MUNICIPALITY',
    'TAXABLE',
    'PROPERTY',
    'HOMESTEAD',
    'EXEMPT',
    'PROPERTY',
    'ASSESSED',
    'VALUATIONS',
  ];
  const pageFooter = ['CLASSIFIED ASSESSED VALUATIONS', 'ALL PROPERTY', 'COUNTY'];

  let totalTaxable = 0;
  let totalHomestead = 0;
  const lines = included.map((name, i) => {
    // Spread synthetic valuations across statutory brackets from Class X through Class I.
    const taxable = 150_000_000 + i * 50_000_000;
    const homestead = 25_000_000;
    const total = taxable + homestead;
    totalTaxable += taxable;
    totalHomestead += homestead;
    return `${name} 100,000,000 50,000,000 100,000,000 50,000,000 ${taxable.toLocaleString('en-US')} ${homestead.toLocaleString('en-US')} ${total.toLocaleString('en-US')}`;
  });
  const grandTotal = totalTaxable + totalHomestead + (opts.badTotal ? 1 : 0);
  const totalsLine = `TOTALS 0 0 0 0 ${totalTaxable.toLocaleString('en-US')} ${totalHomestead.toLocaleString('en-US')} ${grandTotal.toLocaleString('en-US')}`;

  const page1 = [...pageHeader, ...lines.slice(0, half), ...pageFooter].join('\n');
  const page2 = [...pageHeader, ...lines.slice(half), totalsLine, ...pageFooter].join('\n');
  return ['COVER PAGE', page1, page2].join('\f');
}

describe('West Virginia county classification (§ 7-7-3)', () => {
  it('maps every statutory valuation bracket cleanly', () => {
    expect(classifyWvCountyValuation(2_000_000_000)).toBe(1);
    expect(classifyWvCountyValuation(11_533_786_759)).toBe(1);
    expect(classifyWvCountyValuation(1_999_999_999)).toBe(2);
    expect(classifyWvCountyValuation(1_500_000_000)).toBe(2);
    expect(classifyWvCountyValuation(1_499_999_999)).toBe(3);
    expect(classifyWvCountyValuation(1_000_000_000)).toBe(3);
    expect(classifyWvCountyValuation(999_999_999)).toBe(4);
    expect(classifyWvCountyValuation(700_000_000)).toBe(4);
    expect(classifyWvCountyValuation(699_999_999)).toBe(5);
    expect(classifyWvCountyValuation(600_000_000)).toBe(5);
    expect(classifyWvCountyValuation(599_999_999)).toBe(6);
    expect(classifyWvCountyValuation(500_000_000)).toBe(6);
    expect(classifyWvCountyValuation(499_999_999)).toBe(7);
    expect(classifyWvCountyValuation(400_000_000)).toBe(7);
    expect(classifyWvCountyValuation(399_999_999)).toBe(8);
    expect(classifyWvCountyValuation(300_000_000)).toBe(8);
    expect(classifyWvCountyValuation(299_999_999)).toBe(9);
    expect(classifyWvCountyValuation(200_000_000)).toBe(9);
    expect(classifyWvCountyValuation(199_999_999)).toBe(10);
    expect(classifyWvCountyValuation(0)).toBe(10);
    expect(() => classifyWvCountyValuation(-1)).toThrow(RangeError);
  });

  it('parses all 55 counties from a Classified Assessed Valuations text layer and verifies totals', () => {
    const report = parseWvAssessedValuationsPdfText(syntheticWvReportText());
    expect(report).not.toBeNull();
    expect(report?.taxYear).toBe(2026);
    expect(report?.rows).toHaveLength(55);
    expect(report?.rows[0]).toMatchObject({
      geoid: '54001',
      county: 'BARBOUR',
      taxableDollars: 150_000_000,
      homesteadExemptDollars: 25_000_000,
      totalAssessedDollars: 175_000_000,
      countyClass: 10,
    });
    expect(report?.rows[54]).toMatchObject({
      geoid: '54109',
      county: 'WYOMING',
      countyClass: 1,
    });
  });

  it('rejects incomplete county lists or mismatched totals', () => {
    expect(parseWvAssessedValuationsPdfText(syntheticWvReportText({ dropLast: true }))).toBeNull();
    expect(parseWvAssessedValuationsPdfText(syntheticWvReportText({ badTotal: true }))).toBeNull();
    expect(parseWvAssessedValuationsPdfText('unrelated pdf text')).toBeNull();
  });
});
