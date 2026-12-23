import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules, payInForce } from './appropriations.ts';

describe('annual state pay columns on reused templates and bundles', () => {
  it.each([
    ['oh', 8, '2025-12-31', '2026-01-01', '2026-12-31', '2027-01-01'],
    ['il', 8, '2026-06-30', '2026-07-01', '2027-06-30', '2027-07-01'],
  ] as const)(
    'uses the published %s period and no other year',
    async (state, count, before, first, last, after) => {
      const { template } = await fragmentTemplateForTest(
        join(import.meta.dirname, '../../data/templates', state, 'statewide.yaml'),
      );
      const rates = [...template.legislature, ...template.statewide].flatMap(({ pay }) =>
        pay && 'kind' in pay && pay.kind === 'salary' ? [pay] : [],
      );
      expect(rates).toHaveLength(count);
      for (const pay of rates) {
        expect(pay.period).toBe('year');
        expect(payForRules(pay.amount_cents, pay.source_url)).toBeNull();
        for (const [today, valid] of [
          [before, false],
          [first, true],
          [last, true],
          [after, false],
        ] as const) {
          expect(payInForce(pay.source_url, today), today).toBe(valid);
          expect(cachedPayInForce(pay, today, pay.amount_cents), today).toBe(valid);
        }
      }
    },
  );
});
