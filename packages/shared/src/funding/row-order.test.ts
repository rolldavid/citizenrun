import { describe, expect, it } from 'vitest';
import type { ElectionCode, MoneyChannel, RecipientKind } from '../schemas/funding.ts';
import {
  ELECTION_ORDER,
  ROW_FLOOR_CENTS,
  SHORT_LIST_DIRECT_MAX,
  SHORT_LIST_DIRECT_MIN_CENTS,
  SHORT_LIST_SPENDING_MIN_CENTS,
  compareRows,
  isListed,
  shortList,
} from './row-order.ts';
import type { ShortListRow } from './types.ts';

function row(
  key: string,
  channel: MoneyChannel,
  amountNetCents: number | null,
  over: Partial<ShortListRow> = {},
): ShortListRow {
  const recipientKind: RecipientKind | null =
    channel.startsWith('ie_') || channel.startsWith('comm_cost') || channel === 'ec'
      ? null
      : 'campaign';
  return {
    key,
    channel,
    committeeFecId: 'C00000001',
    election: null,
    recipientKind,
    amountNetCents,
    smallGroup: false,
    ...over,
  };
}

const fecId = (n: number): string => `C${String(n).padStart(8, '0')}`;

describe('L-money-row-order constants', () => {
  it('hold the published floors', () => {
    expect(ROW_FLOOR_CENTS).toBe(100_000);
    expect(SHORT_LIST_DIRECT_MIN_CENTS).toBe(1_000_000);
    expect(SHORT_LIST_DIRECT_MAX).toBe(10);
    expect(SHORT_LIST_SPENDING_MIN_CENTS).toBe(1_000_000);
    expect(ELECTION_ORDER).toEqual([
      'primary',
      'general',
      'runoff',
      'special',
      'convention',
      'other',
    ]);
  });
});

describe('compareRows', () => {
  it('orders by channel first', () => {
    const a = row('a', 'earmarked_through', 100_000, { committeeFecId: fecId(1) });
    const b = row('b', 'direct', 100_000, { committeeFecId: fecId(9) });
    expect([a, b].sort(compareRows).map((r) => r.key)).toEqual(['b', 'a']);
  });

  it('the primary sorts before the general for one committee', () => {
    const general = row('a', 'ie_support', 2_000_000, { election: 'general' });
    const primary = row('b', 'ie_support', 2_000_000, { election: 'primary' });
    const none = row('c', 'ie_support', 2_000_000, { election: null });
    const runoff = row('d', 'ie_support', 2_000_000, { election: 'runoff' });
    expect([general, runoff, primary, none].sort(compareRows).map((r) => r.election)).toEqual<
      Array<ElectionCode | null>
    >([null, 'primary', 'general', 'runoff']);
  });

  it('a null committee id sorts last', () => {
    const missing = row('a', 'direct', 1_000_000, { committeeFecId: null });
    const high = row('b', 'direct', 1_000_000, { committeeFecId: fecId(99_999_999) });
    const low = row('c', 'direct', 1_000_000, { committeeFecId: fecId(1) });
    expect([missing, high, low].sort(compareRows).map((r) => r.key)).toEqual(['c', 'b', 'a']);
  });

  it('the key breaks a tie', () => {
    const b = row('b', 'direct', 1_000_000);
    const a = row('a', 'direct', 1_000_000);
    expect([b, a].sort(compareRows).map((r) => r.key)).toEqual(['a', 'b']);
    expect(compareRows(a, a)).toBe(0);
  });
});

describe('isListed', () => {
  const listed = (over: Partial<Parameters<typeof isListed>[0]>) =>
    isListed({
      channel: 'direct',
      amountNetCents: 1_000_000,
      voidsUnloadedCents: null,
      smallGroup: false,
      ...over,
    });

  it('a positive net is listed', () => {
    expect(listed({ amountNetCents: 1 })).toBe(true);
  });

  it('a negative net is not listed', () => {
    expect(listed({ amountNetCents: -1 })).toBe(false);
    expect(listed({ amountNetCents: 0 })).toBe(false);
  });

  it('a voids-only direct row is listed', () => {
    expect(listed({ amountNetCents: 0, voidsUnloadedCents: 500_000 })).toBe(true);
    expect(listed({ amountNetCents: -100, voidsUnloadedCents: 1 })).toBe(true);
    expect(listed({ amountNetCents: 0, voidsUnloadedCents: 0 })).toBe(false);
    expect(
      listed({ channel: 'earmarked_through', amountNetCents: 0, voidsUnloadedCents: 500_000 }),
    ).toBe(false);
  });

  it('a small group is listed with no amount', () => {
    expect(listed({ channel: 'earmarked_through', amountNetCents: null, smallGroup: true })).toBe(
      true,
    );
    expect(listed({ amountNetCents: null })).toBe(false);
  });
});

describe('shortList', () => {
  it('fourteen direct rows of $10,000 short-list the ten lowest committee ids', () => {
    const rows = [14, 3, 9, 1, 12, 7, 5, 11, 2, 13, 8, 4, 10, 6].map((n) =>
      row(`k${String(n)}`, 'direct', 1_000_000 + n, { committeeFecId: fecId(n) }),
    );
    expect(shortList('campaign', rows).map((r) => r.committeeFecId)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(fecId),
    );
  });

  it('an earmarked row of $1,000 is on the short list and a direct row of $9,999 is not', () => {
    expect(shortList('earmarked', [row('e', 'earmarked_through', 100_000)])).toHaveLength(1);
    expect(shortList('earmarked', [row('e', 'earmarked_through', 99_999)])).toHaveLength(0);
    expect(shortList('campaign', [row('d', 'direct', 999_900)])).toHaveLength(0);
    expect(shortList('campaign', [row('d', 'direct', 1_000_000)])).toHaveLength(1);
  });

  it('every small-group earmarked row is short-listed', () => {
    const small = row('s', 'earmarked_through', null, { smallGroup: true });
    expect(shortList('earmarked', [small])).toEqual([small]);
  });

  it('a held row keeps its place', () => {
    // The short list reads stored amounts; a hold changes only the row's line.
    const held = row('held', 'direct', 2_000_000, { committeeFecId: fecId(2) });
    const other = row('other', 'direct', 2_000_000, { committeeFecId: fecId(3) });
    const first = row('first', 'direct', 2_000_000, { committeeFecId: fecId(1) });
    expect(shortList('campaign', [other, held, first]).map((r) => r.key)).toEqual([
      'first',
      'held',
      'other',
    ]);
  });

  it('a spending row of $9,999 is not short-listed and one of $10,000 is', () => {
    expect(shortList('others', [row('s', 'ie_oppose', 999_900)])).toHaveLength(0);
    expect(shortList('others', [row('s', 'ie_oppose', 1_000_000)])).toHaveLength(1);
    expect(shortList('others', [row('s', 'ec', 1_000_000)])).toHaveLength(1);
  });

  it('a leadership group short-lists its direct and earmarked rows separately', () => {
    const lead = (
      key: string,
      channel: MoneyChannel,
      cents: number | null,
      n: number,
      small = false,
    ) =>
      row(key, channel, cents, {
        committeeFecId: fecId(n),
        recipientKind: 'leadership_pac',
        smallGroup: small,
      });
    const directs = Array.from({ length: 12 }, (_, i) =>
      lead(`d${String(i)}`, 'direct', 1_000_000, i + 1),
    );
    const smallDirect = lead('d-small', 'direct', 999_999, 0);
    const earmarkedFloor = lead('e-floor', 'earmarked_through', 100_000, 50);
    const earmarkedUnder = lead('e-under', 'earmarked_through', 99_999, 51);
    const earmarkedSmall = lead('e-small', 'earmarked_through', null, 52, true);
    const result = shortList('leadership', [
      earmarkedSmall,
      ...directs,
      smallDirect,
      earmarkedUnder,
      earmarkedFloor,
    ]).map((r) => r.key);
    expect(result).toEqual([
      ...Array.from({ length: 10 }, (_, i) => `d${String(i)}`),
      'e-floor',
      'e-small',
    ]);
  });

  it('a joint fundraising row of $1,000 is short-listed', () => {
    expect(shortList('jfc', [row('j', 'via_jfc', 100_000)])).toHaveLength(1);
    expect(shortList('jfc', [row('j', 'jfc_transfer', 99_999)])).toHaveLength(0);
    expect(
      shortList('jfc', [row('j', 'earmarked_through', 100_000, { recipientKind: 'jfc' })]),
    ).toHaveLength(1);
  });

  it('a null committee id sorts last on a short list', () => {
    const missing = row('a', 'ie_support', 2_000_000, { committeeFecId: null });
    const known = row('b', 'ie_support', 2_000_000, { committeeFecId: fecId(5) });
    expect(shortList('others', [missing, known]).map((r) => r.key)).toEqual(['b', 'a']);
  });

  it('the bundled and state short lists hold every listed row', () => {
    const state = [
      stateRow('s1', 'state_direct', 'Fixture Builders Association', 250_000),
      stateRow('s2', 'state_direct', 'acme fixture guild', 120_000),
      stateRow('s4', 'state_direct', 'Fixture Under Floor', 1),
    ];
    expect(shortList('state', state).map((r) => r.key)).toEqual(['s2', 's1', 's4']);
    // A state's independent spending is with spending by others: from $10,000 on the short list.
    const spending = [
      stateRow('s3', 'state_ie', 'Fixture Voters Council', 500_000),
      stateRow('s5', 'state_ie', 'Fixture Growers Council', 1_000_000),
    ];
    expect(shortList('others', spending).map((r) => r.key)).toEqual(['s5']);
    const bundled = Array.from({ length: 12 }, (_, i) =>
      row(`b${String(i)}`, 'bundled_3l', 1 + i, { committeeFecId: fecId(100 - i) }),
    );
    const listed = shortList('bundled', bundled);
    expect(listed).toHaveLength(12);
    expect(listed[0]?.key).toBe('b11');
    expect(shortList('bundled', [])).toEqual([]);
  });
});

function stateRow(
  key: string,
  channel: 'state_direct' | 'state_ie',
  donorName: string,
  amountNetCents: number,
): ShortListRow {
  return {
    ...row(key, channel, amountNetCents, { committeeFecId: null }),
    recipientKind: channel === 'state_ie' ? null : 'campaign',
    donorName,
  };
}

describe('compareRows for state and Form 3L rows', () => {
  const keys = (rows: ShortListRow[]): string[] => [...rows].sort(compareRows).map((r) => r.key);

  it('state rows follow the reviewed donor name, ignoring case', () => {
    const builders = stateRow('k1', 'state_direct', 'Fixture Builders Association', 250_000);
    const guild = stateRow('k2', 'state_direct', 'acme fixture guild', 120_000);
    expect(keys([builders, guild])).toEqual(['k2', 'k1']);
    expect(keys([guild, builders])).toEqual(['k2', 'k1']);
    // Accents are ignored too; the amount never orders state rows.
    const accented = stateRow('k3', 'state_direct', 'Ácme Fixture Guilds', 9_000_000);
    expect(keys([accented, builders, guild])).toEqual(['k2', 'k3', 'k1']);
  });

  it('two state rows with one name sort by key', () => {
    const b = stateRow('key-b', 'state_direct', 'Fixture Builders Association', 900_000);
    const a = stateRow('key-a', 'state_direct', 'FIXTURE BUILDERS ASSOCIATION', 100_000);
    expect(keys([b, a])).toEqual(['key-a', 'key-b']);
  });

  it('state contributions come before state spending', () => {
    const spending = stateRow('sp', 'state_ie', 'Aardvark Fixture Council', 500_000);
    const contribution = stateRow('co', 'state_direct', 'Zebra Fixture Fund', 100_000);
    expect(keys([spending, contribution])).toEqual(['co', 'sp']);
  });

  it('Form 3L rows follow the bundler committee id', () => {
    const later = row('later', 'bundled_3l', 9_000_000, { committeeFecId: fecId(99_999_931) });
    const earlier = row('earlier', 'bundled_3l', 100, { committeeFecId: fecId(99_999_901) });
    const direct = row('direct', 'direct', 100, { committeeFecId: fecId(99_999_999) });
    expect(keys([later, earlier, direct])).toEqual(['direct', 'earlier', 'later']);
  });

  it('federal order is unchanged', () => {
    // With donorName absent, null or set on one side only, the FEC id rule decides.
    const a = row('a', 'direct', 100_000, { committeeFecId: fecId(2) });
    const b = row('b', 'direct', 100_000, { committeeFecId: fecId(1), donorName: 'Zzz' });
    const c = row('c', 'direct', 100_000, { committeeFecId: fecId(3), donorName: null });
    expect(keys([a, b, c])).toEqual(['b', 'a', 'c']);
  });
});
