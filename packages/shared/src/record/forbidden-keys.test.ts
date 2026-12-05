import { describe, expect, it } from 'vitest';
import { FORBIDDEN_RECORD_KEYS, findForbiddenKeys } from './forbidden-keys.ts';

describe('findForbiddenKeys', () => {
  it('finds a forbidden key at any depth', () => {
    expect(findForbiddenKeys({ a: [{ b: { note: 1 } }] })).toEqual(['a[0].b.note']);
    expect(
      findForbiddenKeys({ periods: [{ groups: [{}, { rows: [{}, {}, {}, { note: null }] }] }] }),
    ).toEqual(['periods[0].groups[1].rows[3].note']);
    expect(findForbiddenKeys([{ employer: 'x', address: { transactionId: 'y' } }])).toEqual([
      '[0].employer',
      '[0].address',
      '[0].address.transactionId',
    ]);
  });

  it('ignores values', () => {
    expect(findForbiddenKeys({ x: 'note' })).toEqual([]);
    expect(findForbiddenKeys(['note', 'employer', null, 3])).toEqual([]);
  });

  it('honours the allow list', () => {
    expect(findForbiddenKeys({ note: 'a', reporterId: 'b' }, ['note'])).toEqual(['reporterId']);
    expect(findForbiddenKeys({ items: [{ note: 'a' }] }, ['note'])).toEqual([]);
  });

  it('lists the ten forbidden keys', () => {
    expect(FORBIDDEN_RECORD_KEYS).toEqual([
      'transactionId',
      'memoText',
      'purposeText',
      'contributorName',
      'employer',
      'address',
      'lobbyistName',
      'reporterId',
      'note',
      'requesterContact',
    ]);
  });
});
