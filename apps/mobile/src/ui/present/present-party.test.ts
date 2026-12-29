import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { PartyFacts } from '@/lib/view-models/depth.types';

import { partyWords } from './present-party';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const FACTS: PartyFacts = {
  party: 'democratic',
  fusion: [],
  partisan: true,
  proof: null,
  disputed: false,
  sourceUrl: null,
};

const wordsOf = (over: Partial<PartyFacts>): string | null => partyWords({ ...FACTS, ...over }, t);

describe('partyWords', () => {
  it('one party, on a partisan ballot or where nothing says how the ballot reads', () => {
    expect(wordsOf({})).toBe('Democratic');
    expect(wordsOf({ party: 'green', partisan: null })).toBe('Green');
    // A key the catalog has no word for is stored data, in its own words with a first capital.
    expect(wordsOf({ party: 'zz_harvest_party' })).toBe('Zz harvest party');
  });

  it('every line of a fusion candidate, the main party first and once', () => {
    expect(wordsOf({ fusion: ['working_families'] })).toBe('Democratic, Working families');
    expect(wordsOf({ party: 'republican', fusion: ['libertarian', 'independent'] })).toBe(
      'Republican, Libertarian, Independent',
    );
    expect(wordsOf({ fusion: ['democratic'] })).toBe('Democratic');
  });

  it('nothing on a nonpartisan ballot, where the sources differ, and where no party is known', () => {
    expect(wordsOf({ partisan: false })).toBeNull();
    expect(wordsOf({ disputed: true })).toBeNull();
    expect(wordsOf({ party: null })).toBeNull();
    expect(wordsOf({ party: null, partisan: null })).toBeNull();
  });
});
