import { describe, expect, it } from 'vitest';
import { claimKey } from './keys.ts';
import {
  fundingNoneKey,
  isPersonClaimsKey,
  parseFundingNoneKey,
  parseTopicLineKey,
  personClaimsKey,
  topicLineKey,
} from './target-keys.ts';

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

describe('topicLineKey and parseTopicLineKey', () => {
  it('a topic line key round-trips', () => {
    const key = topicLineKey('bioguide:X000001', 'rent-housing');
    expect(key).toBe('bioguide:X000001|rent-housing');
    expect(parseTopicLineKey(key)).toEqual({
      personKey: 'bioguide:X000001',
      issueId: 'rent-housing',
    });
  });

  it('a key with a colon in the person key parses', () => {
    expect(parseTopicLineKey('fixture:people:12|utility-bills')).toEqual({
      personKey: 'fixture:people:12',
      issueId: 'utility-bills',
    });
  });

  it('refuses an empty person key, a pipe in the person key and an issue that is not kebab', () => {
    expect(parseTopicLineKey('|rent-housing')).toBeNull();
    expect(parseTopicLineKey('a|b|rent-housing')).toBeNull();
    expect(parseTopicLineKey('bioguide:X000001|Rent-Housing')).toBeNull();
    expect(parseTopicLineKey('bioguide:X000001|')).toBeNull();
    expect(parseTopicLineKey('bioguide:X000001')).toBeNull();
    expect(() => topicLineKey('a|b', 'rent-housing')).toThrow(RangeError);
    expect(() => topicLineKey('bioguide:X000001', 'rent housing')).toThrow(RangeError);
  });
});

describe('personClaimsKey and isPersonClaimsKey', () => {
  it('a person claims key is recognised and a claim key is not', () => {
    const key = personClaimsKey('bioguide:X000001');
    expect(key).toBe('bioguide:X000001|*');
    expect(isPersonClaimsKey(key)).toBe(true);
    const claim = claimKey({
      personKey: 'bioguide:X000001',
      bodyKey: 'us-house',
      familyId: 'rent-housing.limit-rent-increases',
      kind: 'votes',
    });
    expect(isPersonClaimsKey(claim)).toBe(false);
    expect(isPersonClaimsKey('|*')).toBe(false);
  });
});
