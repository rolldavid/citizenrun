import { describe, expect, it } from 'vitest';
import { fundingNoneKey, parseFundingNoneKey } from './target-keys.ts';

describe('fundingNoneKey and parseFundingNoneKey', () => {
  it('builds and parses a none key', () => {
    const key = fundingNoneKey('bioguide:X000001', 'federal', 2026, 'ie_none');
    expect(key).toBe('bioguide:X000001|federal|2026|ie_none');
    expect(parseFundingNoneKey(key)).toEqual({
      personKey: 'bioguide:X000001',
      scope: 'federal',
      cycle: 2026,
      line: 'ie_none',
    });
    expect(parseFundingNoneKey('bioguide:X000001|federal|2026|no_committee_money')?.line).toBe(
      'no_committee_money',
    );
  });

  it('refuses an odd cycle', () => {
    expect(parseFundingNoneKey('bioguide:X000001|federal|2025|ie_none')).toBeNull();
    expect(parseFundingNoneKey('bioguide:X000001|NC|2025|ie_none')).toBeNull();
    expect(() => fundingNoneKey('bioguide:X000001', 'federal', 2025, 'ie_none')).toThrow(
      RangeError,
    );
    expect(() => fundingNoneKey('bioguide:X000001', 'NC', 2025, 'ie_none')).toThrow(RangeError);
  });

  it('refuses an unknown line', () => {
    expect(parseFundingNoneKey('bioguide:X000001|federal|2026|topic_none')).toBeNull();
    expect(parseFundingNoneKey('bioguide:X000001|federal|2026|')).toBeNull();
  });

  it('refuses a scope that is neither federal nor a state code', () => {
    expect(parseFundingNoneKey('bioguide:X000001|nc|2026|ie_none')).toBeNull();
    expect(parseFundingNoneKey('federal|2026|ie_none')).toBeNull();
  });

  it('keeps pipes and colons inside the person key', () => {
    const personKey = 'filing:a|b|c|d';
    const key = fundingNoneKey(personKey, 'federal', 2026, 'ie_none');
    expect(key).toBe('filing:a|b|c|d|federal|2026|ie_none');
    expect(parseFundingNoneKey(key)).toEqual({
      personKey,
      scope: 'federal',
      cycle: 2026,
      line: 'ie_none',
    });
  });
});
