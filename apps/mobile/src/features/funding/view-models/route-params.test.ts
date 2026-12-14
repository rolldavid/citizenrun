import { describe, expect, it, vi } from 'vitest';

import { committeeFocus, committeesParam, cycleParam, personFundingFocus } from './route-params';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

describe('cycleParam', () => {
  it('takes an even year from 2000 to 2100', () => {
    expect(cycleParam('2026')).toBe(2026);
    expect(cycleParam('2000')).toBe(2000);
    expect(cycleParam('2100')).toBe(2100);
    expect(cycleParam(['2024', '2026'])).toBe(2024);
  });

  it('ignores anything else', () => {
    for (const value of ['2025', '1998', '2102', '26', '2026.0', ' 2026', 'x', '']) {
      expect(cycleParam(value)).toBeNull();
    }
    expect(cycleParam(undefined)).toBeNull();
  });
});

describe('personFundingFocus', () => {
  const row = 'fec:2026:C00000009:C00000001:direct';

  it('takes the first present of row, link and none', () => {
    expect(personFundingFocus({ row, link: 'x', none: 'ie_none' })).toEqual({
      param: 'row',
      value: row,
    });
    expect(personFundingFocus({ link: 'link-key', none: 'ie_none' })).toEqual({
      param: 'link',
      value: 'link-key',
    });
    expect(personFundingFocus({ none: 'no_committee_money' })).toEqual({
      param: 'none',
      value: 'no_committee_money',
    });
    expect(personFundingFocus({})).toBeNull();
  });

  it('a none that names neither line is no focus', () => {
    expect(personFundingFocus({ none: 'something' })).toBeNull();
  });
});

describe('committeeFocus', () => {
  it('a fact by its key, else the platform status', () => {
    expect(committeeFocus({ fact: 'a|b', platform: '1' })).toEqual({ param: 'fact', value: 'a|b' });
    expect(committeeFocus({ platform: '1' })).toEqual({ param: 'platform', value: '1' });
    expect(committeeFocus({ platform: 'yes' })).toBeNull();
    expect(committeeFocus({})).toBeNull();
  });
});

describe('the committees a topic line names', () => {
  it('lands on them after row, link and none', () => {
    const committees = 'fec:C00000001,fec:X1,fec:C00000002';
    expect(personFundingFocus({ committees })).toEqual({
      param: 'committees',
      value: 'fec:C00000001,fec:C00000002',
    });
    expect(personFundingFocus({ row: 'r1', committees })).toEqual({ param: 'row', value: 'r1' });
    expect(personFundingFocus({ none: 'ie_none', committees })).toEqual({
      param: 'none',
      value: 'ie_none',
    });
    expect(personFundingFocus({ committees: 'org:fixture' })).toBeNull();
  });

  it('reads the keys as the section filters by them', () => {
    expect(committeesParam(['fec:C00000002,fec:C00000001', 'fec:C00000003'])).toEqual([
      'fec:C00000002',
      'fec:C00000001',
    ]);
    expect(committeesParam(undefined)).toBeNull();
    expect(committeesParam('')).toBeNull();
  });
});
