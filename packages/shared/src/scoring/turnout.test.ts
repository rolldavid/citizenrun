import { describe, expect, expectTypeOf, it } from 'vitest';
import type { TurnoutClass } from './turnout-class.ts';
import { TURNOUT_TABLE, turnoutRow } from './turnout.ts';

describe('turnoutRow', () => {
  it.each([
    ['presidential_general', 100, 55],
    ['midterm_general', 75, 40],
    ['odd_year_general', 45, 20],
    ['primary', 35, 15],
    ['standalone_local', 25, 10],
    ['odd_year_statewide', 45, 20],
    ['spring_local', 25, 10],
    ['spring_with_presidential_primary', 35, 15],
    ['runoff', 25, 10],
  ] as const)('every class has its row: %s', (turnoutClass, factorPct, sharePct) => {
    expect(turnoutRow(turnoutClass)).toEqual({ factorPct, sharePct });
  });

  it('the table has exactly the nine classes of TurnoutClass', () => {
    expectTypeOf<keyof typeof TURNOUT_TABLE>().toEqualTypeOf<TurnoutClass>();
    const classes: TurnoutClass[] = [
      'presidential_general',
      'midterm_general',
      'odd_year_general',
      'primary',
      'standalone_local',
      'odd_year_statewide',
      'spring_local',
      'spring_with_presidential_primary',
      'runoff',
    ];
    expect(Object.keys(TURNOUT_TABLE).sort()).toEqual([...classes].sort());
  });
});
