import { describe, expect, it } from 'vitest';

import { group } from '../view-models/group.fixtures';

import { findMembers } from './find-members';

const names = (text: string): (string | undefined)[] =>
  findMembers(group.people, text).map(({ user }) => user?.handle);

describe('findMembers', () => {
  it('finds by a part of the name or the handle, in any order of words', () => {
    expect(names('dana')).toEqual(['dana.okafor']);
    expect(names('okafor DANA')).toEqual(['dana.okafor']);
    expect(names('@test_river')).toEqual(['test_river']);
    expect(names('Dána')).toEqual(['dana.okafor']);
  });

  it('leaves everybody where nothing is typed, and nobody hidden is found', () => {
    expect(findMembers(group.people, '  ')).toBe(group.people);
    expect(names('hidden')).toEqual([]);
  });
});
