import { entityKey, moneyRowKey } from '@citizenrun/shared/funding';
import { describe, expect, it, vi } from 'vitest';

import { focusScope, rowScope } from './funding-section.build';
import { personMoney } from './money-fixture-builders';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const WA = moneyRowKey({
  form: 'state',
  state: 'WA',
  cycle: 2026,
  stateFilerId: 'F-1001',
  entityKey: entityKey({ kind: 'state', state: 'WA', slug: 'fixture-builders' }),
  channel: 'state_direct',
  position: null,
});
const LA = moneyRowKey({
  form: 'state',
  state: 'LA',
  cycle: 2025,
  stateFilerId: 'F-2001',
  entityKey: entityKey({ kind: 'state', state: 'LA', slug: 'fixture-energy' }),
  channel: 'state_ie',
  position: 'oppose',
});

describe('receipt keys', () => {
  it('rowScope reads a federal key', () => {
    expect(rowScope('fec:2026:C00000009:C00000001:direct')).toBe('federal');
    expect(rowScope('fec:2026:H6ZZ00001:C00000001:ie_support:general')).toBe('federal');
  });
  it('rowScope reads a state key', () => {
    expect(rowScope(WA)).toBe('WA');
    expect(rowScope(LA)).toBe('LA');
  });
  it('rowScope refuses anything else', () => {
    for (const value of [
      '',
      'WA',
      'fec:nonsense',
      'WA:2026:invalid',
      'fixture:2026:C00000009:bundled_people',
    ]) {
      expect(rowScope(value)).toBeNull();
    }
  });
});

it('focusScope', () => {
  const money = personMoney({ scopes: ['federal', 'WA'] });
  const focus = { param: 'row', value: WA } as const;
  expect(focusScope(money, focus)).toBe('WA');
  expect(focusScope({ ...money, scope: 'WA' }, focus)).toBeNull();
  expect(focusScope(personMoney(), focus)).toBeNull();
  expect(focusScope(money, { param: 'none', value: WA })).toBeNull();
  expect(focusScope(money, { param: 'row', value: 'WA' })).toBeNull();
  expect(focusScope(money, null)).toBeNull();
});
