import { describe, expect, it } from 'vitest';
import { SYNONYM_TERM_MAX_WORDS, synonymGroups } from './synonyms.ts';

describe('synonymGroups', () => {
  it("follows the contract's example", () => {
    expect(
      synonymGroups(
        'why is my light bill so expensive',
        new Map([['light', ['electric', 'electricity']]]),
      ),
    ).toEqual(['why', 'is', 'my', 'light electric electricity', 'bill', 'so', 'expensive']);
  });

  it('lets the longest term win', () => {
    expect(SYNONYM_TERM_MAX_WORDS).toBe(3);
    const three = new Map<string, readonly string[]>([
      ['tax', ['levy']],
      ['tax break', ['abatement', 'incentive']],
      ['tax breaks for', ['subsidy']],
    ]);
    expect(synonymGroups('tax breaks for schools', three)).toEqual([
      'tax breaks for subsidy',
      'schools',
    ]);
    const two = new Map<string, readonly string[]>([['tax break', ['abatement', 'incentive']]]);
    expect(synonymGroups('tax break now', two)).toEqual(['tax break abatement incentive', 'now']);
    expect(synonymGroups('a tax', three)).toEqual(['a', 'tax levy']);
  });

  it('expands in one pass only', () => {
    const chain = new Map<string, readonly string[]>([
      ['light', ['power']],
      ['power', ['electric']],
    ]);
    expect(synonymGroups('light', chain)).toEqual(['light power']);
    expect(synonymGroups('light power', chain)).toEqual(['light power', 'power electric']);
  });

  it('returns the words when there are no synonyms', () => {
    expect(synonymGroups('wake county sheriff', new Map())).toEqual(['wake', 'county', 'sheriff']);
  });

  it('does not change case', () => {
    expect(synonymGroups('light', new Map([['Light', ['electric']]]))).toEqual(['light']);
  });
});
