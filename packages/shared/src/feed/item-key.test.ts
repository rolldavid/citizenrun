import { describe, expect, it } from 'vitest';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  ITEM_KEY_MAX,
  SET_LOCATION_ITEM_KEY,
  SUGGESTIONS_ITEM_KEY,
  candidacyItemKey,
  deadlineItemKey,
  isItemKey,
  officeIdOfItemKey,
  officeItemKey,
  paidItemKey,
  postItemKey,
  resultItemKey,
  shareItemKey,
  spotlightItemKey,
  storyItemKey,
} from './item-key.ts';

// Fixture version 7 uuids.
const ID = '0195a3b4-7c2d-7e8f-8a9b-0c1d2e3f4a5b';
const OTHER_ID = '0195a3b4-7c2d-7e8f-9a9b-0c1d2e3f4a5c';

describe('item keys', () => {
  it('every builder makes a valid key', () => {
    const cases: [string, string][] = [
      [postItemKey(ID), `post:${ID}`],
      [shareItemKey(ID), `share:${ID}`],
      [officeItemKey(ID), `office:${ID}`],
      [resultItemKey(ID), `result:${ID}`],
      [deadlineItemKey(ID), `deadline:${ID}`],
      [candidacyItemKey(ID), `candidacy:${ID}`],
      [spotlightItemKey('rent-housing'), 'spotlight:rent-housing'],
      [paidItemKey('state'), 'paid:state'],
      [paidItemKey('districts'), 'paid:districts'],
      [paidItemKey('nation'), 'paid:nation'],
      [storyItemKey('school-board', 2027), 'story:school-board:2027'],
      [SUGGESTIONS_ITEM_KEY, 'suggestions'],
      [SET_LOCATION_ITEM_KEY, 'set_location'],
      [CONFIRM_DISTRICTS_ITEM_KEY, 'confirm_districts'],
    ];
    for (const [key, expected] of cases) {
      expect(key).toBe(expected);
      expect(isItemKey(key), key).toBe(true);
      expect(key.length).toBeLessThanOrEqual(ITEM_KEY_MAX);
    }
  });

  it('accepts every form of L-item-key', () => {
    for (const key of [
      `post:${ID}`,
      `share:${ID}`,
      `office:${OTHER_ID}`,
      `result:${ID}`,
      `deadline:${ID}`,
      `candidacy:${ID}`,
      'spotlight:schools',
      'spotlight:data-centers-ai',
      'paid:districts',
      'paid:state',
      'paid:nation',
      'story:us-house:2028',
      'suggestions',
      'set_location',
      'confirm_districts',
    ]) {
      expect(isItemKey(key), key).toBe(true);
    }
  });

  it('refuses malformed keys', () => {
    for (const key of [
      `office:${ID.toUpperCase()}`,
      `office:${ID.slice(1)}`,
      'paid:county',
      'story:school-board:20271',
      'spotlight:Rent',
      'spotlight:rent--housing',
      'suggestion',
      '',
      'post:',
      ` post:${ID}`,
      `post:${ID}\n`,
    ]) {
      expect(isItemKey(key), key).toBe(false);
    }
  });

  it('builders refuse bad input', () => {
    expect(() => officeItemKey('ABC')).toThrow(RangeError);
    expect(() => storyItemKey('school-board', 99999)).toThrow(RangeError);
    expect(() => storyItemKey('school-board', 999)).toThrow(RangeError);
    expect(() => postItemKey(ID.toUpperCase())).toThrow(RangeError);
    expect(() => spotlightItemKey(' schools')).toThrow(RangeError);
  });

  it('reads the office of an office key', () => {
    expect(officeIdOfItemKey(`office:${ID}`)).toBe(ID);
    expect(officeIdOfItemKey(`share:${ID}`)).toBeNull();
    expect(officeIdOfItemKey('spotlight:schools')).toBeNull();
    expect(officeIdOfItemKey('office:ABC')).toBeNull();
  });
});
