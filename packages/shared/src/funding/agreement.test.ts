import { describe, expect, it } from 'vitest';
import { createI18n } from '../i18n/index.ts';
import { renderLine } from '../record/render-line.ts';
import { line } from '../record/templates.ts';
import { moneyAgreement } from './agreement.ts';
import { moneyAgreement as fromIndex } from './index.ts';

describe('moneyAgreement', () => {
  it('no second source when either figure is null', () => {
    expect(moneyAgreement(null, 1_000_000)).toBe('no_second_source');
    expect(moneyAgreement(1_000_000, null)).toBe('no_second_source');
    expect(moneyAgreement(null, null)).toBe('no_second_source');
  });

  it('agrees within a tenth of a percent', () => {
    expect(moneyAgreement(1_000_999, 1_000_000)).toBe('agrees');
    expect(moneyAgreement(1_000_000, 1_000_000)).toBe('agrees');
    // The boundary: 1,000 cents off a summary of 1,000,000 is exactly a tenth of a percent.
    expect(moneyAgreement(1_001_000, 1_000_000)).toBe('agrees');
    expect(moneyAgreement(1_001_001, 1_000_000)).toBe('conflict');
    expect(moneyAgreement(999_000, 1_000_000)).toBe('agrees');
    expect(moneyAgreement(998_999, 1_000_000)).toBe('conflict');
  });

  it('both zero agree', () => {
    expect(moneyAgreement(0, 0)).toBe('agrees');
  });

  it('rows above a zero summary conflict', () => {
    expect(moneyAgreement(1, 0)).toBe('conflict');
    expect(moneyAgreement(5_000, 0)).toBe('conflict');
  });

  it('a summary below zero never agrees with rows', () => {
    expect(moneyAgreement(0, -1)).toBe('conflict');
  });

  it('a summary 1% above the rows conflicts', () => {
    expect(moneyAgreement(1_000_000, 1_010_000)).toBe('conflict');
  });

  it('amounts past what a double multiplies exactly are still compared exactly', () => {
    const big = Number.MAX_SAFE_INTEGER - 1;
    expect(moneyAgreement(big, big)).toBe('agrees');
    expect(moneyAgreement(big, big - 1)).toBe('agrees');
  });

  it('refuses a figure that is not a whole number of cents', () => {
    expect(() => moneyAgreement(1.5, 1)).toThrow(RangeError);
    expect(() => moneyAgreement(1, Number.NaN)).toThrow(RangeError);
  });

  it('is exported from the funding entry point', () => {
    expect(fromIndex).toBe(moneyAgreement);
  });
});

describe('money.totals_conflict', () => {
  it('renders both figures as filed, with the agency and the window', () => {
    const { t } = createI18n();
    const rendered = renderLine(
      line('money.totals_conflict', {
        name: 'Fixture Legislator',
        agency: 'Fixture State Ethics Agency',
        rowsCents: 1_000_000,
        secondSourceCents: 1_010_000,
        from: '2024-01-01',
        to: '2025-12-31',
      }),
      t,
    );
    expect(rendered).toContain(
      "Fixture Legislator's campaign reports to Fixture State Ethics Agency",
    );
    expect(rendered).toContain('$10,000 in itemized contributions');
    expect(rendered).toContain('summary pages state $10,100');
    expect(rendered).toContain('Both figures are shown as filed.');
  });
});
