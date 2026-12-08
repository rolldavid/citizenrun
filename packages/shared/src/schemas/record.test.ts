import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { limitLine } from '../funding/limit.ts';
import type { LimitLine } from '../funding/limit.ts';
import { medianLine } from '../funding/median.ts';
import type { MedianLine } from '../funding/median.ts';
import { FORBIDDEN_RECORD_KEYS } from '../record/forbidden-keys.ts';
import type { RenderedLine } from '../record/templates.ts';
import { MEMBER_VOTE_OPTIONS, YES_MEANS } from '../record/vocab.ts';
import * as record from './record.ts';
import {
  MONEY_TARGET_TYPES,
  OverrideValueSchema,
  RecordReportInputSchema,
  RenderedLineSchema,
} from './record.ts';

/** Every property name a JSON Schema declares, at any depth. */
function propertyNames(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) {
      propertyNames(item, found);
    }
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) {
      if (key === 'properties' && typeof child === 'object' && child !== null) {
        for (const name of Object.keys(child)) {
          found.add(name);
        }
      }
      propertyNames(child, found);
    }
  }
  return found;
}

const REPORT = {
  targetType: 'money_row',
  targetKey: 'fixture:row:1',
  sourceUrl: 'https://www.fec.gov/data/receipts/',
  reason: 'wrong_value',
};

describe('record shapes', () => {
  it('a note is trimmed', () => {
    expect(RecordReportInputSchema.parse({ ...REPORT, note: '  the amount differs  ' })).toEqual({
      ...REPORT,
      note: 'the amount differs',
    });
    expect(RecordReportInputSchema.parse(REPORT)).toEqual(REPORT);
    expect(RecordReportInputSchema.parse({ ...REPORT, note: null }).note).toBeNull();
  });

  it('a note of 1,001 characters is refused', () => {
    expect(RecordReportInputSchema.safeParse({ ...REPORT, note: 'a'.repeat(1000) }).success).toBe(
      true,
    );
    expect(RecordReportInputSchema.safeParse({ ...REPORT, note: 'a'.repeat(1001) }).success).toBe(
      false,
    );
  });

  it('a note of spaces only is refused', () => {
    expect(RecordReportInputSchema.safeParse({ ...REPORT, note: '    ' }).success).toBe(false);
  });

  it('a target key of 301 characters is refused', () => {
    expect(
      RecordReportInputSchema.safeParse({ ...REPORT, targetKey: 'k'.repeat(300) }).success,
    ).toBe(true);
    expect(
      RecordReportInputSchema.safeParse({ ...REPORT, targetKey: 'k'.repeat(301) }).success,
    ).toBe(false);
  });

  it('a report drops unknown keys and keeps the target types of the one list', () => {
    expect(RecordReportInputSchema.parse({ ...REPORT, extra: 'x' })).not.toHaveProperty('extra');
    expect(RecordReportInputSchema.safeParse({ ...REPORT, targetType: 'vote' }).success).toBe(
      false,
    );
    expect(MONEY_TARGET_TYPES).toEqual([
      'money_row',
      'entity_link',
      'entity_platform',
      'finance_link',
      'funding_none',
    ]);
  });

  it('an unknown template is refused', () => {
    expect(RenderedLineSchema.safeParse({ template: 'money.bundled', values: {} }).success).toBe(
      false,
    );
    expect(
      RenderedLineSchema.safeParse({
        template: 'record.correction_in_force',
        values: { date: '2026-11-16' },
      }).success,
    ).toBe(true);
  });

  it('a value holding an array is refused', () => {
    expect(
      RenderedLineSchema.safeParse({ template: 'money.not_shown', values: { count: [1, 2] } })
        .success,
    ).toBe(false);
    expect(
      RenderedLineSchema.safeParse({ template: 'money.not_shown', values: { count: { n: 1 } } })
        .success,
    ).toBe(false);
  });

  it('no record shape holds a forbidden key', () => {
    // A report's own body names `note`; the walk covers every shape a response may carry.
    const schemas: Array<[string, z.ZodType]> = [];
    for (const [name, value] of Object.entries(record)) {
      if (value instanceof z.ZodType && name !== 'RecordReportInputSchema') {
        schemas.push([name, value]);
      }
    }
    expect(schemas.length).toBeGreaterThan(10);
    const forbidden: readonly string[] = FORBIDDEN_RECORD_KEYS;
    for (const [name, schema] of schemas) {
      const names = propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }));
      expect(
        [...names].filter((key) => forbidden.includes(key)),
        name,
      ).toEqual([]);
    }
    expect(propertyNames(z.toJSONSchema(RecordReportInputSchema)).has('note')).toBe(true);
  });

  it("the money logic's lines are rendered lines", () => {
    expectTypeOf<LimitLine>().toExtend<RenderedLine>();
    expectTypeOf<MedianLine>().toExtend<RenderedLine>();
    const limit = limitLine(
      {
        channel: 'direct',
        recipientKind: 'campaign',
        cycle: 2026,
        committeeName: 'Fixture Committee A PAC',
      },
      true,
    );
    const median = medianLine(
      {
        channel: 'earmarked_through',
        recipientKind: 'campaign',
        amountShown: true,
        cycle: 2026,
        committeeName: 'Fixture Committee A PAC',
      },
      'house',
      { campaigns: 10, medianCents: 250000 },
    );
    expect(limit).not.toBeNull();
    expect(median).not.toBeNull();
    expect(RenderedLineSchema.parse(limit)).toEqual(limit);
    expect(RenderedLineSchema.parse(median)).toEqual(median);
  });
});

describe('override values', () => {
  it('each money override parses', () => {
    const values = [
      { targetType: 'money_row', action: 'withdraw' },
      { targetType: 'money_row', action: 'set', amountNetCents: 250000, count: 3 },
      { targetType: 'money_row', action: 'set', amountNetCents: 0, count: null },
      { targetType: 'funding_none', action: 'under_review' },
      { targetType: 'entity_link', action: 'withdraw' },
      { targetType: 'entity_platform', action: 'set_platform' },
      { targetType: 'finance_link', action: 'withdraw' },
    ];
    for (const value of values) {
      expect(OverrideValueSchema.parse(value)).toEqual(value);
    }
  });

  it('each record override parses', () => {
    const values = [
      { targetType: 'measure_label', action: 'withdraw' },
      {
        targetType: 'measure_label',
        action: 'set',
        yesMeans: 'reverses',
        familyId: 'rent-housing.limit-rent-increases',
        clean: 'clean',
      },
      { targetType: 'member_vote', action: 'set', option: 'no' },
      { targetType: 'member_vote', action: 'withdraw' },
      { targetType: 'person_quote', action: 'withdraw' },
      { targetType: 'topic_line', action: 'under_review' },
      { targetType: 'entity_topic_link', action: 'withdraw' },
    ];
    for (const value of values) {
      expect(OverrideValueSchema.parse(value)).toEqual(value);
    }
  });

  it('a claim override is refused', () => {
    expect(OverrideValueSchema.safeParse({ targetType: 'claim', action: 'withdraw' }).success).toBe(
      false,
    );
  });

  it('a member vote set needs an option', () => {
    expect(
      OverrideValueSchema.safeParse({ targetType: 'member_vote', action: 'set' }).success,
    ).toBe(false);
  });

  it('a label set with an unknown family form is refused', () => {
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'measure_label',
        action: 'set',
        yesMeans: 'advances',
        familyId: 'Rent',
        clean: 'clean',
      }).success,
    ).toBe(false);
  });

  it('the vote option and direction come from the vocabularies', () => {
    for (const option of MEMBER_VOTE_OPTIONS) {
      expect(
        OverrideValueSchema.safeParse({ targetType: 'member_vote', action: 'set', option }).success,
        option,
      ).toBe(true);
    }
    for (const yesMeans of [...YES_MEANS, null]) {
      expect(
        OverrideValueSchema.safeParse({
          targetType: 'measure_label',
          action: 'set',
          yesMeans,
          familyId: null,
          clean: 'clean',
        }).success,
        String(yesMeans),
      ).toBe(true);
    }
  });

  it('a money row correction needs an amount', () => {
    expect(
      OverrideValueSchema.safeParse({ targetType: 'money_row', action: 'set', count: 1 }).success,
    ).toBe(false);
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'money_row',
        action: 'withdraw',
        amountNetCents: 1,
      }).success,
    ).toBe(false);
  });

  it('a negative amount is refused', () => {
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'money_row',
        action: 'set',
        amountNetCents: -1,
        count: null,
      }).success,
    ).toBe(false);
  });
});
