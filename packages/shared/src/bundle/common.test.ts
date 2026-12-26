import { describe, expect, it } from 'vitest';
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  FieldMetaMapSchema,
  FieldMetaRowSchema,
  IsoInstantSchema,
  LOADER_SCHEMA_REVISION,
  LocalTimeSchema,
  SafeUrlSchema,
  text,
} from './common.ts';

const CHECKED_AT = '2026-11-16T03:00:00.000Z';

describe('bundle common schemas', () => {
  it('schema constants', () => {
    expect(BUNDLE_SCHEMA_VERSION).toBe(1);
    expect(BUNDLE_SCHEMA_REVISION).toBe(38);
    // The loader reads a revision before the writer sends it (D-702).
    expect(LOADER_SCHEMA_REVISION).toBe(39);
  });

  describe('the derived mark', () => {
    const derivedRow = {
      source_url: 'https://example.test/fixture-results',
      quote: null,
      confidence: 'low',
      checked_at: CHECKED_AT,
      derived: { rule: 'result_winner', inputs: ['fixture-results:2024-11-05:fixture-office'] },
    };

    it('a derived row at low parses', () => {
      const parsed = FieldMetaRowSchema.parse(derivedRow);
      expect(parsed.derived).toEqual({
        rule: 'result_winner',
        inputs: ['fixture-results:2024-11-05:fixture-office'],
      });
      for (const rule of ['result_cycle', 'no_filing_after_close', 'term_count']) {
        expect(
          FieldMetaRowSchema.safeParse({ ...derivedRow, derived: { ...derivedRow.derived, rule } })
            .success,
        ).toBe(true);
      }
      // A row with no mark still parses, and has none.
      const plain: Record<string, unknown> = { ...derivedRow };
      delete plain.derived;
      expect(FieldMetaRowSchema.parse(plain).derived).toBeUndefined();
    });

    it('a derived row at medium is refused unless term_count', () => {
      const medium = { ...derivedRow, confidence: 'medium', quote: 'Fixture quote.' };
      for (const rule of ['result_cycle', 'result_winner', 'no_filing_after_close']) {
        expect(
          FieldMetaRowSchema.safeParse({ ...medium, derived: { ...medium.derived, rule } }).success,
        ).toBe(false);
        expect(
          FieldMetaRowSchema.safeParse({
            ...medium,
            confidence: 'high',
            derived: { ...medium.derived, rule },
          }).success,
        ).toBe(false);
      }
      expect(
        FieldMetaRowSchema.safeParse({
          ...medium,
          derived: { rule: 'term_count', inputs: ['us-house'] },
        }).success,
      ).toBe(true);
      // The mark does not lift the source rule: medium still needs a quote.
      expect(
        FieldMetaRowSchema.safeParse({
          ...medium,
          quote: null,
          derived: { rule: 'term_count', inputs: ['us-house'] },
        }).success,
      ).toBe(false);
    });

    it('an unknown rule is refused', () => {
      for (const rule of ['result_guess', 'RESULT_WINNER', '', null]) {
        expect(
          FieldMetaRowSchema.safeParse({ ...derivedRow, derived: { ...derivedRow.derived, rule } })
            .success,
        ).toBe(false);
      }
      expect(
        FieldMetaRowSchema.safeParse({
          ...derivedRow,
          derived: { ...derivedRow.derived, note: 'x' },
        }).success,
      ).toBe(false);
    });

    it('eleven inputs are refused', () => {
      const keys = (n: number) => Array.from({ length: n }, (_, i) => `fixture-key-${String(i)}`);
      const withInputs = (inputs: unknown) => ({
        ...derivedRow,
        derived: { rule: 'result_cycle', inputs },
      });
      expect(FieldMetaRowSchema.safeParse(withInputs(keys(10))).success).toBe(true);
      expect(FieldMetaRowSchema.safeParse(withInputs(keys(11))).success).toBe(false);
      expect(FieldMetaRowSchema.safeParse(withInputs([])).success).toBe(false);
      expect(FieldMetaRowSchema.safeParse(withInputs([''])).success).toBe(false);
    });
  });

  it('field proof needs a source above low', () => {
    const full = {
      source_url: 'https://example.test/fixture-source',
      quote: 'Fixture quote.',
      checked_at: CHECKED_AT,
    };
    for (const confidence of ['high', 'medium'] as const) {
      expect(FieldMetaRowSchema.safeParse({ ...full, confidence }).success).toBe(true);
      expect(FieldMetaRowSchema.safeParse({ ...full, confidence, source_url: null }).success).toBe(
        false,
      );
      expect(FieldMetaRowSchema.safeParse({ ...full, confidence, quote: null }).success).toBe(
        false,
      );
    }
    expect(
      FieldMetaRowSchema.safeParse({
        source_url: null,
        quote: null,
        confidence: 'low',
        checked_at: CHECKED_AT,
      }).success,
    ).toBe(true);
    expect(FieldMetaRowSchema.safeParse({ ...full, confidence: 'high', extra: 'x' }).success).toBe(
      false,
    );
    expect(
      FieldMetaRowSchema.safeParse({
        ...full,
        confidence: 'high',
        rule_citation: 'Fixture Code 1-1',
        population_source: 'acs5',
        population_year: 2023,
      }).success,
    ).toBe(true);
  });

  it('field proof keys are snake case', () => {
    const entry = { source_url: null, quote: null, confidence: 'low', checked_at: CHECKED_AT };
    expect(FieldMetaMapSchema.safeParse({ pay_annual_cents: entry }).success).toBe(true);
    expect(FieldMetaMapSchema.safeParse({ payAnnualCents: entry }).success).toBe(false);
  });

  it('safe links are https only', () => {
    for (const bad of [
      'http://example.test',
      'javascript:alert(1)',
      'data:text/html,x',
      'https://user:pass@example.test',
    ]) {
      expect(SafeUrlSchema.safeParse(bad).success).toBe(false);
    }
    const prefix = 'https://example.test/';
    const longest = prefix + 'a'.repeat(2048 - prefix.length);
    expect(longest).toHaveLength(2048);
    expect(SafeUrlSchema.safeParse(longest).success).toBe(true);
    expect(SafeUrlSchema.safeParse(`${longest}a`).success).toBe(false);
  });

  it('text refuses control characters and empty strings', () => {
    const schema = text(10);
    expect(schema.safeParse('Fixture').success).toBe(true);
    expect(schema.safeParse('').success).toBe(false);
    expect(schema.safeParse('a\u0000b').success).toBe(false);
    expect(schema.safeParse('a\nb').success).toBe(false);
    expect(schema.safeParse('a\u001fb').success).toBe(false);
    expect(schema.safeParse('a\u007fb').success).toBe(false);
    expect(schema.safeParse('a'.repeat(11)).success).toBe(false);
  });

  it('instants carry milliseconds and Z', () => {
    expect(IsoInstantSchema.safeParse('2027-03-05T22:00:00.000Z').success).toBe(true);
    expect(IsoInstantSchema.safeParse('2027-03-05T22:00:00Z').success).toBe(false);
    expect(IsoInstantSchema.safeParse('2027-03-05T22:00:00.000+00:00').success).toBe(false);
  });

  it('local times are 24-hour', () => {
    expect(LocalTimeSchema.safeParse('00:00').success).toBe(true);
    expect(LocalTimeSchema.safeParse('23:59').success).toBe(true);
    expect(LocalTimeSchema.safeParse('24:00').success).toBe(false);
    expect(LocalTimeSchema.safeParse('7:00').success).toBe(false);
  });
});
