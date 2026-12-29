import { describe, expect, it } from 'vitest';
import { isMulticandidate, limitLine } from './limit.ts';

describe('isMulticandidate', () => {
  it.each<[string | null, boolean | null]>([
    ['Q', true],
    ['W', true],
    ['N', false],
    ['V', false],
    ['O', null],
    ['q', null],
    [null, null],
  ])('%s gives %s', (type, expected) => {
    expect(isMulticandidate(type)).toBe(expected);
  });
});

const ROW = {
  channel: 'direct',
  recipientKind: 'campaign',
  cycle: 2026,
  committeeName: 'A PAC',
};

describe('limitLine', () => {
  it('a multicandidate committee gives the $5,000 line', () => {
    expect(limitLine(ROW, true)).toEqual({
      template: 'money.limit_multicandidate',
      values: { committee: 'A PAC', limitCents: 500_000 },
    });
  });

  it('another committee gives the individual limit of the cycle', () => {
    expect(limitLine(ROW, false)).toEqual({
      template: 'money.limit_other',
      values: { committee: 'A PAC', limitCents: 350_000 },
    });
    expect(limitLine({ ...ROW, cycle: 2024 }, false)?.values.limitCents).toBe(330_000);
  });

  it('a 2022 direct row from a committee that is not multicandidate carries money.limit_other with limitCents 290000', () => {
    expect(limitLine({ ...ROW, cycle: 2022 }, false)).toEqual({
      template: 'money.limit_other',
      values: { committee: 'A PAC', limitCents: 290_000 },
    });
    // A multicandidate committee's line is the same $5,000 in every period.
    expect(limitLine({ ...ROW, cycle: 2022 }, true)?.values.limitCents).toBe(500_000);
  });

  it('a cycle with no published limit gives no line, including 2028 until FEC prints it', () => {
    expect(limitLine({ ...ROW, cycle: 2016 }, false)).toBeNull();
    expect(limitLine({ ...ROW, cycle: 2028 }, false)).toBeNull();
  });

  it('an unknown status gives no line', () => {
    expect(limitLine(ROW, null)).toBeNull();
  });

  it('a leadership PAC row gives no line', () => {
    expect(limitLine({ ...ROW, recipientKind: 'leadership_pac' }, true)).toBeNull();
  });

  it('an earmarked row gives no line', () => {
    expect(limitLine({ ...ROW, channel: 'earmarked_through' }, true)).toBeNull();
  });
});
