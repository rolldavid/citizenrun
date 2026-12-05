import { describe, expect, it } from 'vitest';
import { itemUrl, parseItemUrl } from './item-url.ts';

const ORIGIN = 'https://app.example.test';
const ROW_KEY = 'fec:2026:C99999801:C99999901:direct';
const LINK_KEY = 'filing:a|b|H9ZZ00001|2026';
const FACT_KEY = 'fec:C99999901|connected_org|fec:C99999902|';
const NONE_KEY = 'bioguide:X000001|federal|2026|no_committee_money';

describe('itemUrl and parseItemUrl', () => {
  it('each money target round-trips', () => {
    const rowPath = itemUrl({
      targetType: 'money_row',
      targetKey: ROW_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
    });
    expect(rowPath).toBe(
      '/c/fixture-person-1/funding?row=fec%3A2026%3AC99999801%3AC99999901%3Adirect',
    );
    expect(parseItemUrl(ORIGIN + rowPath, ORIGIN)).toEqual({
      targetType: 'money_row',
      targetKey: ROW_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
      none: null,
    });

    const linkPath = itemUrl({
      targetType: 'finance_link',
      targetKey: LINK_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
    });
    expect(linkPath).toBe('/c/fixture-person-1/funding?link=filing%3Aa%7Cb%7CH9ZZ00001%7C2026');
    expect(parseItemUrl(ORIGIN + linkPath, ORIGIN)).toEqual({
      targetType: 'finance_link',
      targetKey: LINK_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
      none: null,
    });

    const nonePath = itemUrl({
      targetType: 'funding_none',
      targetKey: NONE_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
    });
    expect(nonePath).toBe('/c/fixture-person-1/funding?none=no_committee_money&cycle=2026');
    expect(parseItemUrl(ORIGIN + nonePath, ORIGIN)).toEqual({
      targetType: 'funding_none',
      targetKey: null,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
      none: { line: 'no_committee_money', cycle: 2026 },
    });

    const factPath = itemUrl({
      targetType: 'entity_link',
      targetKey: FACT_KEY,
      personSlug: null,
      committeeFecId: 'C99999901',
    });
    expect(factPath).toBe(
      '/committees/C99999901?fact=fec%3AC99999901%7Cconnected_org%7Cfec%3AC99999902%7C',
    );
    expect(parseItemUrl(ORIGIN + factPath, ORIGIN)).toEqual({
      targetType: 'entity_link',
      targetKey: FACT_KEY,
      personSlug: null,
      committeeFecId: 'C99999901',
      none: null,
    });

    const platformPath = itemUrl({
      targetType: 'entity_platform',
      targetKey: 'fec:C99999901',
      personSlug: null,
      committeeFecId: 'C99999901',
    });
    expect(platformPath).toBe('/committees/C99999901?platform=1');
    expect(parseItemUrl(ORIGIN + platformPath, ORIGIN)).toEqual({
      targetType: 'entity_platform',
      targetKey: 'fec:C99999901',
      personSlug: null,
      committeeFecId: 'C99999901',
      none: null,
    });
  });

  it('throws when the slug or committee id it needs is null', () => {
    expect(() =>
      itemUrl({
        targetType: 'money_row',
        targetKey: ROW_KEY,
        personSlug: null,
        committeeFecId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({
        targetType: 'entity_platform',
        targetKey: 'fec:C99999901',
        personSlug: 'fixture-person-1',
        committeeFecId: null,
      }),
    ).toThrow(RangeError);
  });

  it('a foreign origin is null', () => {
    const path = '/committees/C99999901?platform=1';
    expect(parseItemUrl(`https://app.example.test.evil.test${path}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`http://app.example.test${path}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`https://app.example.test:8443${path}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(path, ORIGIN)).toBeNull();
    expect(parseItemUrl('not a url', ORIGIN)).toBeNull();
  });

  it('an upper-case committee id in lower case is null', () => {
    expect(parseItemUrl(`${ORIGIN}/committees/c00797670?platform=1`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/committees/C00797670?platform=1`, ORIGIN)).not.toBeNull();
  });

  it('a path with both row and link is null', () => {
    const query = `row=${encodeURIComponent(ROW_KEY)}&link=${encodeURIComponent(LINK_KEY)}`;
    expect(parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?${query}`, ORIGIN)).toBeNull();
    expect(
      parseItemUrl(
        `${ORIGIN}/committees/C99999901?platform=1&fact=${encodeURIComponent(FACT_KEY)}`,
        ORIGIN,
      ),
    ).toBeNull();
    expect(
      parseItemUrl(
        `${ORIGIN}/c/fixture-person-1/funding?row=${encodeURIComponent(ROW_KEY)}&row=${encodeURIComponent(ROW_KEY)}`,
        ORIGIN,
      ),
    ).toBeNull();
  });

  it('a none line needs a cycle', () => {
    expect(parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=ie_none`, ORIGIN)).toBeNull();
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=topic_none&cycle=2026`, ORIGIN),
    ).toBeNull();
  });

  it('an odd cycle is null', () => {
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=ie_none&cycle=2025`, ORIGIN),
    ).toBeNull();
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=ie_none&cycle=1998`, ORIGIN),
    ).toBeNull();
  });

  it('a row key that does not parse is null', () => {
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?row=fec%3A2026%3Ax`, ORIGIN),
    ).toBeNull();
    expect(
      parseItemUrl(`${ORIGIN}/c/Fixture/funding?row=${encodeURIComponent(ROW_KEY)}`, ORIGIN),
    ).toBeNull();
    expect(
      parseItemUrl(
        `${ORIGIN}/c/fixture-person-1/funding/?row=${encodeURIComponent(ROW_KEY)}`,
        ORIGIN,
      ),
    ).toBeNull();
  });

  it('the none path has no key and names its line', () => {
    const parsed = parseItemUrl(
      `${ORIGIN}/c/fixture-person-1/funding?none=ie_none&cycle=2026`,
      ORIGIN,
    );
    expect(parsed?.targetKey).toBeNull();
    expect(parsed?.none).toEqual({ line: 'ie_none', cycle: 2026 });
  });
});
