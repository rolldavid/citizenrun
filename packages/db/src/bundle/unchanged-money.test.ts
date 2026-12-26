import { MONEY_KIND_FILES } from '@citizenrun/shared/kinds';
import type { MoneyKindFileName } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { MONEY_LOOKUPS, moneyFilesToRead } from './unchanged-money.ts';

const every = new Set<MoneyKindFileName>(MONEY_KIND_FILES);
const read = (...changed: MoneyKindFileName[]): string[] =>
  [...moneyFilesToRead(every, new Set(changed))].sort();

describe('moneyFilesToRead', () => {
  it('reads nothing when nothing changed', () => {
    expect(read()).toEqual([]);
  });

  it('reads a changed file with all it looks into, and leaves the rest', () => {
    expect(read('state_lobbying_rows')).toEqual([
      'donor_entities',
      'donor_entity_names',
      'entity_groups',
      'state_lobbying_rows',
    ]);
    expect(read('money_category_breakdowns')).toEqual([
      'donor_categories',
      'donor_entities',
      'donor_entity_names',
      'entity_groups',
      'money_category_breakdowns',
    ]);
  });

  it('reads the comparisons and the benchmarks when what they are worked out from changed', () => {
    expect(read('money_receipts')).toContain('money_comparisons');
    expect(read('money_person_cycles')).toContain('money_win_benchmarks');
    expect(read('finance_filer_links')).toEqual(
      expect.arrayContaining([
        'money_receipts',
        'money_person_cycles',
        'money_comparisons',
        'money_spending_lines',
      ]),
    );
    expect(read('donor_categories')).toContain('money_category_breakdowns');
  });

  it('reads the reports with the links and scopes, and the campaigns of a seat with the scopes', () => {
    expect(read('money_reports')).toEqual([
      'finance_filer_links',
      'issue_money_lists',
      'money_reports',
      'money_scopes',
    ]);
    expect(read('money_seat_cycles')).toEqual([
      'issue_money_lists',
      'money_scopes',
      'money_seat_cycles',
    ]);
    expect(read('finance_filer_links')).toContain('money_reports');
    expect(read('money_scopes')).toEqual(
      expect.arrayContaining(['money_reports', 'money_seat_cycles']),
    );
  });

  it('whatever changed, no file read is judged by one that is left out, nor one left out by a changed one', () => {
    for (const file of MONEY_KIND_FILES) {
      const files = new Set(read(file));
      for (const name of MONEY_KIND_FILES) {
        if (files.has(name)) {
          expect(MONEY_LOOKUPS[name].filter((other) => !files.has(other))).toEqual([]);
        } else {
          expect(MONEY_LOOKUPS[name]).not.toContain(file);
        }
      }
    }
  });

  it('a file read again brings what it looks into, not what is judged by it', () => {
    const again = moneyFilesToRead(every, new Set(), new Set(['money_person_cycles']));
    expect([...again]).toEqual(expect.arrayContaining(['finance_filer_links', 'money_scopes']));
    expect(again.has('money_receipts')).toBe(false);
    expect(again.has('money_win_benchmarks')).toBe(false);
  });

  it('names no file the edition does not list', () => {
    const listed = new Set<MoneyKindFileName>(['donor_entities', 'state_lobbying_rows']);
    expect([...moneyFilesToRead(listed, new Set(['state_lobbying_rows']))].sort()).toEqual([
      'donor_entities',
      'state_lobbying_rows',
    ]);
  });
});
