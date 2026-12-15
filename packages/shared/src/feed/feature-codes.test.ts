import { describe, expect, it } from 'vitest';
import { ISSUE_IDS } from '../design/issues.ts';
import { CARD_TYPES } from './card-types.ts';
import {
  CARD_TYPE_CODES,
  FEATURE_CODES,
  OFFICE_LEVEL_CODES,
  PLATFORM_CODES,
  REASON_CODES,
} from './feature-codes.ts';

describe('feature codes', () => {
  it('codes are exactly the table', () => {
    expect(CARD_TYPE_CODES).toEqual({
      post: 0,
      repost: 1,
      office_share: 2,
      run_against: 3,
      sleeper_win: 4,
      deadline: 5,
      new_filing: 6,
      results: 7,
      nationwide_story: 8,
      issue_spotlight: 9,
      paid_offices: 10,
      suggested_follows: 11,
      set_location: 12,
      confirm_districts: 13,
    });
    expect(REASON_CODES).toEqual({
      follow: 0,
      district: 1,
      state: 2,
      issue: 3,
      deadline: 4,
      popular: 5,
      explore: 6,
    });
    expect(OFFICE_LEVEL_CODES).toEqual({ local: 0, county: 1, state: 2, federal: 3, special: 4 });
    expect(PLATFORM_CODES).toEqual({ ios: 0, android: 1, web: 2 });
  });

  it('lists follow code order', () => {
    expect(FEATURE_CODES.card_type[3]).toBe('run_against');
    expect(FEATURE_CODES.card_type[13]).toBe('confirm_districts');
    expect(FEATURE_CODES.card_type[5]).toBe('deadline');
    expect(FEATURE_CODES.reason[6]).toBe('explore');
    expect(FEATURE_CODES.office_level[4]).toBe('special');
    expect(FEATURE_CODES.platform).toEqual(['ios', 'android', 'web']);
    expect(Object.keys(FEATURE_CODES)).toEqual([
      'card_type',
      'reason',
      'office_level',
      'item_issue',
      'platform',
    ]);
  });

  it('every card type has one code', () => {
    expect(FEATURE_CODES.card_type).toHaveLength(14);
    expect(new Set(FEATURE_CODES.card_type)).toEqual(new Set(CARD_TYPES));
    // The vocabulary's order is not the code order.
    expect(FEATURE_CODES.card_type).not.toEqual(CARD_TYPES);
  });

  it('item issue codes are issues.sort minus one', () => {
    expect(FEATURE_CODES.item_issue).toEqual(ISSUE_IDS);
    expect(FEATURE_CODES.item_issue[0]).toBe('rent-housing');
    expect(FEATURE_CODES.item_issue[18]).toBe('foreign-wars');
    expect(FEATURE_CODES.item_issue).toHaveLength(19);
  });

  it('codes are 0 to n-1 with no gap', () => {
    const tables: [Readonly<Record<string, number>>, readonly string[]][] = [
      [CARD_TYPE_CODES, FEATURE_CODES.card_type],
      [REASON_CODES, FEATURE_CODES.reason],
      [OFFICE_LEVEL_CODES, FEATURE_CODES.office_level],
      [PLATFORM_CODES, FEATURE_CODES.platform],
    ];
    for (const [codes, list] of tables) {
      const values = Object.values(codes).sort((a, b) => a - b);
      expect(values).toEqual(Array.from({ length: values.length }, (_, i) => i));
      list.forEach((name, index) => {
        expect(codes[name]).toBe(index);
      });
    }
  });
});
