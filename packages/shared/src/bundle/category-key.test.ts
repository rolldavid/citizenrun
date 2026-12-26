import { describe, expect, it } from 'vitest';
import { categoryBreakdownKey, parseCategoryBreakdownKey } from './category-key.ts';

// L-money-keys, the category breakdown form: test vectors, the round trip and the refusals.

describe('categoryBreakdownKey', () => {
  it('builds the person and committee forms', () => {
    expect(
      categoryBreakdownKey('federal', 2026, 'person', 'zz-fixture-person', 'individuals'),
    ).toBe('cat|federal|2026|person|zz-fixture-person|individuals');
    expect(categoryBreakdownKey('federal', 2026, 'person', 'zz-fixture-person', 'committees')).toBe(
      'cat|federal|2026|person|zz-fixture-person|committees',
    );
    expect(categoryBreakdownKey('WA', 2025, 'person', 'zz-fixture-person', 'individuals')).toBe(
      'cat|WA|2025|person|zz-fixture-person|individuals',
    );
    expect(categoryBreakdownKey('federal', 2024, 'committee', 'fec:C99999901', 'individuals')).toBe(
      'cat|federal|2024|committee|fec:C99999901|individuals',
    );
    expect(
      categoryBreakdownKey('ZZ', 2026, 'committee', 'state:ZZ:fixture-pac', 'committees'),
    ).toBe('cat|ZZ|2026|committee|state:ZZ:fixture-pac|committees');
  });

  it('a person key holding the separator round-trips', () => {
    const key = categoryBreakdownKey('federal', 2026, 'person', 'filing:ZZ|2026|a', 'individuals');
    expect(key).toBe('cat|federal|2026|person|filing:ZZ|2026|a|individuals');
    expect(parseCategoryBreakdownKey(key)).toEqual({
      scope: 'federal',
      cycle: 2026,
      subjectKind: 'person',
      subjectKey: 'filing:ZZ|2026|a',
      givers: 'individuals',
    });
  });

  it('every built key parses back to its parts', () => {
    const cases = [
      ['federal', 2020, 'person', 'zz-p', 'committees'],
      ['TX', 2023, 'committee', 'org:fixture-org', 'individuals'],
      ['ZZ-TOWN', 2025, 'person', 'zz-p', 'individuals'],
      ['ZZ-TOWN', 2025, 'committee', 'state:ZZ-TOWN:fixture-pac', 'committees'],
    ] as const;
    for (const [scope, cycle, subjectKind, subjectKey, givers] of cases) {
      const key = categoryBreakdownKey(scope, cycle, subjectKind, subjectKey, givers);
      expect(parseCategoryBreakdownKey(key)).toEqual({
        scope,
        cycle,
        subjectKind,
        subjectKey,
        givers,
      });
    }
  });

  it('refuses a part that does not fit', () => {
    for (const scope of ['ZZ-', 'ZZ-A', 'zz-town', 'ZZ-ABCDEFGHI']) {
      expect(() => categoryBreakdownKey(scope, 2025, 'person', 'p', 'individuals')).toThrow(
        RangeError,
      );
    }
    expect(() => categoryBreakdownKey('us', 2026, 'person', 'p', 'individuals')).toThrow(
      RangeError,
    );
    expect(() => categoryBreakdownKey('federal', 2025, 'person', 'p', 'individuals')).toThrow(
      RangeError,
    );
    expect(() => categoryBreakdownKey('federal', 1974, 'person', 'p', 'individuals')).toThrow(
      RangeError,
    );
    expect(() => categoryBreakdownKey('federal', 2026, 'person', '', 'individuals')).toThrow(
      RangeError,
    );
    expect(() => categoryBreakdownKey('federal', 2026, 'person', 'a\nb', 'individuals')).toThrow(
      RangeError,
    );
    expect(() =>
      categoryBreakdownKey('federal', 2026, 'committee', 'C99999901', 'committees'),
    ).toThrow(RangeError);
    expect(() =>
      categoryBreakdownKey('federal', 2026, 'person', 'p'.repeat(600), 'individuals'),
    ).toThrow(RangeError);
  });

  it('the parser refuses anything the builder does not make', () => {
    for (const key of [
      'cat|federal|2026|person|p',
      'cat|federal|2025|person|p|individuals',
      'cat|federal|2026|people|p|individuals',
      'cat|federal|2026|person|p|givers',
      'cat|federal|02026|person|p|individuals',
      'cat|federal|2026|committee|C99999901|committees',
      'cat|federal|2026|person||individuals',
      'kat|federal|2026|person|p|individuals',
    ]) {
      expect(parseCategoryBreakdownKey(key), key).toBeNull();
    }
  });
});
