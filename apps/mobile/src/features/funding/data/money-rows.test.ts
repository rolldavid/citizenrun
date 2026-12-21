import { useListPersonMoneyRowsInfinite } from '@citizenrun/shared/api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as moneyRows from './money-rows';

vi.mock('@citizenrun/shared/api', () => ({ useListPersonMoneyRowsInfinite: vi.fn(() => ({})) }));

const ID = '01890000-0000-7000-8000-0000000000f1';
const KEYS = ['fec:C00000001', 'fec:C00000002'] as const;

/** The parameters and the `enabled` flag of the last call of the generated hook. */
function lastCall(): { params: unknown; enabled: unknown } {
  const call = vi.mocked(useListPersonMoneyRowsInfinite).mock.calls.at(-1);
  if (call === undefined) throw new Error('the generated hook was not called');
  return { params: call[1], enabled: call[2]?.query?.enabled };
}

afterEach(() => {
  vi.mocked(useListPersonMoneyRowsInfinite).mockClear();
});

describe('the topic rows hook', () => {
  const input = {
    personId: ID,
    cycle: 2026,
    group: 'campaign' as const,
    committees: KEYS,
    enabled: true,
  };

  it('asks for one group of the named committees, 50 rows a page', () => {
    moneyRows.useTopicRowsPages(input);
    expect(lastCall()).toEqual({
      params: {
        scope: 'federal',
        cycle: 2026,
        channel: 'direct',
        recipientKind: 'campaign',
        committee: 'fec:C00000001,fec:C00000002',
        limit: 50,
      },
      enabled: true,
    });
    moneyRows.useTopicRowsPages({ ...input, group: 'earmarked' });
    expect(lastCall().params).toMatchObject({
      channel: 'earmarked_through',
      recipientKind: 'campaign',
    });
  });

  it('the topic rows hook is disabled without keys', () => {
    moneyRows.useTopicRowsPages({ ...input, committees: null });
    expect(lastCall().enabled).toBe(false);
    moneyRows.useTopicRowsPages({ ...input, committees: [] });
    expect(lastCall().enabled).toBe(false);
  });

  it('is disabled without a person, a period or the host asking', () => {
    moneyRows.useTopicRowsPages({ ...input, personId: null });
    expect(lastCall().enabled).toBe(false);
    moneyRows.useTopicRowsPages({ ...input, cycle: null });
    expect(lastCall().enabled).toBe(false);
    moneyRows.useTopicRowsPages({ ...input, enabled: false });
    expect(lastCall().enabled).toBe(false);
  });
});
