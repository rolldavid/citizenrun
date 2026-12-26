import { describe, expect, it } from 'vitest';
import { localScopesIn, officeBenchmarkScope, officeMoneyScope } from './money-scope.ts';

describe('the money scope of an office', () => {
  it('is federal for every federal office, by its level', () => {
    const filed = [{ scope: 'ZZ-TOWN', cycle: 2026 }];
    expect(officeMoneyScope({ level: 'federal', state: 'ZZ' }, filed)).toBe('federal');
    expect(officeBenchmarkScope({ level: 'federal', state: 'ZZ' })).toBe('federal');
  });

  it('is the local scope of the newest period filed for the office, else the state', () => {
    const office = { level: 'local', state: 'ZZ' };
    expect(officeMoneyScope(office, [])).toBe('ZZ');
    expect(
      officeMoneyScope(office, [
        { scope: 'ZZ-AAA', cycle: 2022 },
        { scope: 'ZZ-TOWN', cycle: 2026 },
        { scope: 'ZZ-BBB', cycle: 2026 },
      ]),
    ).toBe('ZZ-BBB');
    // What winners raise is stored for a state, never for a city.
    expect(officeBenchmarkScope(office)).toBe('ZZ');
  });

  it('reads the loaded local scopes of the office’s own state only', () => {
    expect(localScopesIn('ZZ', ['federal', 'ZZ', 'ZZ-TOWN', 'YY-TOWN', 'ZZ-AAA'])).toEqual([
      'ZZ-AAA',
      'ZZ-TOWN',
    ]);
  });
});
