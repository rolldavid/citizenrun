import type { Level } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { leadingOfEachLevel } from './leading-of-each-level';

describe('leadingOfEachLevel', () => {
  it('takes the first three of each level and keeps the order on both sides', () => {
    const items: readonly (readonly [string, Level])[] = [
      ['town 1', 'local'],
      ['town 2', 'local'],
      ['house 1', 'state'],
      ['town 3', 'local'],
      ['town 4', 'local'],
      ['senate 1', 'state'],
      ['town 5', 'local'],
    ];
    const { leading, others } = leadingOfEachLevel(items, ([, level]) => level);
    expect(leading.map(([name]) => name)).toEqual([
      'town 1',
      'town 2',
      'house 1',
      'town 3',
      'senate 1',
    ]);
    expect(others.map(([name]) => name)).toEqual(['town 4', 'town 5']);
  });
});
