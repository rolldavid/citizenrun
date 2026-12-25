import { describe, expect, it } from 'vitest';
import {
  MoneyChannelSchema,
  type MoneyChannel,
  type MoneyGroupName,
  type RecipientKind,
} from '../schemas/funding.ts';
import {
  MONEY_CHANNELS,
  OUTSIDE_CHANNELS,
  SPENDING_CHANNELS,
  channelIndex,
  groupOf,
  listRecipientKind,
  rowRecipientKind,
  showAllQuery,
  sumLikeRows,
} from './channels.ts';

describe('L-money-channels', () => {
  it('the channels keep the registry order', () => {
    expect([...MONEY_CHANNELS]).toEqual([
      'direct',
      'earmarked_through',
      'ie_support',
      'ie_oppose',
      'comm_cost_support',
      'comm_cost_oppose',
      'ec',
      'via_jfc',
      'jfc_transfer',
      'bundled_3l',
      'state_direct',
      'state_ie',
    ]);
    expect([...MONEY_CHANNELS]).toEqual(MoneyChannelSchema.options);
    expect([...SPENDING_CHANNELS]).toEqual([
      'ie_support',
      'ie_oppose',
      'comm_cost_support',
      'comm_cost_oppose',
      'ec',
    ]);
    MONEY_CHANNELS.forEach((c, i) => {
      expect(channelIndex(c)).toBe(i);
    });
  });

  it.each<[MoneyChannel, RecipientKind, MoneyGroupName]>([
    ['direct', 'campaign', 'campaign'],
    ['earmarked_through', 'campaign', 'earmarked'],
    ['direct', 'leadership_pac', 'leadership'],
    ['earmarked_through', 'leadership_pac', 'leadership'],
    ['earmarked_through', 'jfc', 'jfc'],
    ['via_jfc', 'campaign', 'jfc'],
    ['jfc_transfer', 'campaign', 'jfc'],
    ['ie_support', 'campaign', 'others'],
    ['ie_oppose', 'leadership_pac', 'others'],
    ['comm_cost_support', 'jfc', 'others'],
    ['comm_cost_oppose', 'campaign', 'others'],
    ['ec', 'campaign', 'others'],
    ['bundled_3l', 'campaign', 'bundled'],
    ['state_direct', 'campaign', 'state'],
    ['state_ie', 'campaign', 'others'],
  ])('each channel and recipient kind lands in its group: %s to %s is %s', (c, k, g) => {
    expect(groupOf(c, k)).toBe(g);
  });

  it('a direct row to a joint committee throws', () => {
    expect(() => groupOf('direct', 'jfc')).toThrow(RangeError);
    expect(() => groupOf('via_jfc', 'jfc')).toThrow(RangeError);
    expect(() => groupOf('bundled_3l', 'leadership_pac')).toThrow(RangeError);
  });

  it('like rows sum', () => {
    expect(sumLikeRows([])).toBe(0);
    expect(
      sumLikeRows([
        { channel: 'direct', amountNetCents: 1_000_000 },
        { channel: 'direct', amountNetCents: 250_000 },
        { channel: 'direct', amountNetCents: -50_000 },
      ]),
    ).toBe(1_200_000);
  });

  it('two channels refuse to sum', () => {
    expect(() =>
      sumLikeRows([
        { channel: 'direct', amountNetCents: 1_000_000 },
        { channel: 'earmarked_through', amountNetCents: 1_000_000 },
      ]),
    ).toThrow(RangeError);
  });

  it('a spending row reads as a campaign row', () => {
    for (const c of SPENDING_CHANNELS) {
      expect(rowRecipientKind(c, null)).toBe('campaign');
      expect(listRecipientKind(c, null)).toBe('campaign');
    }
    expect(rowRecipientKind('direct', 'leadership_pac')).toBe('leadership_pac');
    expect(rowRecipientKind('earmarked_through', 'jfc')).toBe('jfc');
    expect(() => rowRecipientKind('direct', null)).toThrow(RangeError);
  });

  it('a joint fundraising share is listed with the jfc group', () => {
    expect(listRecipientKind('via_jfc', 'campaign')).toBe('jfc');
    expect(listRecipientKind('jfc_transfer', 'campaign')).toBe('jfc');
    expect(listRecipientKind('earmarked_through', 'jfc')).toBe('jfc');
    expect(listRecipientKind('direct', 'campaign')).toBe('campaign');
    expect(listRecipientKind('earmarked_through', 'campaign')).toBe('campaign');
    // via_jfc and jfc_transfer are stored with the kind campaign and still show on the jfc page.
    expect(rowRecipientKind('via_jfc', 'campaign')).toBe('campaign');
  });

  it("each group's show-all query", () => {
    expect(showAllQuery('campaign')).toEqual({ channels: ['direct'], recipientKind: 'campaign' });
    expect(showAllQuery('earmarked')).toEqual({
      channels: ['earmarked_through'],
      recipientKind: 'campaign',
    });
    expect(showAllQuery('others')).toEqual({
      channels: [
        'ie_support',
        'ie_oppose',
        'comm_cost_support',
        'comm_cost_oppose',
        'ec',
        'state_ie',
      ],
      recipientKind: 'campaign',
    });
    expect(showAllQuery('leadership')).toEqual({
      channels: ['direct', 'earmarked_through'],
      recipientKind: 'leadership_pac',
    });
    expect(showAllQuery('jfc')).toEqual({
      channels: ['earmarked_through', 'via_jfc', 'jfc_transfer'],
      recipientKind: 'jfc',
    });
    expect(showAllQuery('bundled')).toEqual({
      channels: ['bundled_3l'],
      recipientKind: 'campaign',
    });
    expect(showAllQuery('state')).toEqual({
      channels: ['state_direct'],
      recipientKind: 'campaign',
    });
  });

  it('every row of the jfc show-all query is matched under jfc', () => {
    const q = showAllQuery('jfc');
    const rows: Array<[MoneyChannel, RecipientKind]> = [
      ['earmarked_through', 'jfc'],
      ['via_jfc', 'campaign'],
      ['jfc_transfer', 'campaign'],
    ];
    for (const [c, k] of rows) {
      expect(q.channels).toContain(c);
      expect(listRecipientKind(c, k)).toBe(q.recipientKind);
      expect(groupOf(c, k)).toBe('jfc');
    }
  });

  it('a Form 3L row is in the bundled group', () => {
    expect(groupOf('bundled_3l', 'campaign')).toBe('bundled');
    expect(groupOf('bundled_3l', rowRecipientKind('bundled_3l', 'campaign'))).toBe('bundled');
    expect(() => groupOf('bundled_3l', 'jfc')).toThrow(RangeError);
  });

  it('a state contribution is in the state group and state spending is with spending by others', () => {
    expect(groupOf('state_direct', 'campaign')).toBe('state');
    for (const kind of ['campaign', 'leadership_pac', 'jfc'] as const) {
      expect(groupOf('state_ie', kind)).toBe('others');
    }
    expect(() => groupOf('state_direct', 'leadership_pac')).toThrow(RangeError);
  });

  it('a state spending row reads as a campaign row', () => {
    expect(rowRecipientKind('state_ie', null)).toBe('campaign');
    expect(listRecipientKind('state_ie', null)).toBe('campaign');
    expect(groupOf('state_ie', rowRecipientKind('state_ie', null))).toBe('others');
    expect(rowRecipientKind('state_direct', 'campaign')).toBe('campaign');
    expect(listRecipientKind('state_direct', 'campaign')).toBe('campaign');
    // A state contribution row stores its kind.
    expect(() => rowRecipientKind('state_direct', null)).toThrow(RangeError);
  });

  it('the bundled and state groups have their show-all queries', () => {
    const rows: Array<[MoneyChannel, RecipientKind | null, MoneyGroupName]> = [
      ['bundled_3l', 'campaign', 'bundled'],
      ['state_direct', 'campaign', 'state'],
      ['state_ie', null, 'others'],
    ];
    for (const [c, stored, group] of rows) {
      const q = showAllQuery(group);
      expect(q.channels).toContain(c);
      expect(listRecipientKind(c, stored)).toBe(q.recipientKind);
      expect(groupOf(c, rowRecipientKind(c, stored))).toBe(group);
    }
  });

  it('every channel is in exactly one show-all query of its recipient kind, so no row is lost or sent twice', () => {
    const groups: MoneyGroupName[] = [
      'campaign',
      'earmarked',
      'others',
      'leadership',
      'jfc',
      'bundled',
      'state',
    ];
    const rows: Array<[MoneyChannel, RecipientKind | null]> = [
      ['direct', 'campaign'],
      ['direct', 'leadership_pac'],
      ['earmarked_through', 'campaign'],
      ['earmarked_through', 'leadership_pac'],
      ['earmarked_through', 'jfc'],
      ['via_jfc', 'campaign'],
      ['jfc_transfer', 'campaign'],
      ['bundled_3l', 'campaign'],
      ['state_direct', 'campaign'],
      ...OUTSIDE_CHANNELS.map((c): [MoneyChannel, null] => [c, null]),
    ];
    expect(new Set(rows.map(([c]) => c))).toEqual(new Set(MONEY_CHANNELS));
    for (const [channel, stored] of rows) {
      const holding = groups.filter((group) => {
        const q = showAllQuery(group);
        return (
          q.channels.includes(channel) && listRecipientKind(channel, stored) === q.recipientKind
        );
      });
      expect(holding, `${channel} ${String(stored)}`).toEqual([
        groupOf(channel, rowRecipientKind(channel, stored)),
      ]);
    }
  });

  it('two state channels still refuse to sum', () => {
    expect(() =>
      sumLikeRows([
        { channel: 'state_direct', amountNetCents: 250_000 },
        { channel: 'state_ie', amountNetCents: 500_000 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      sumLikeRows([
        { channel: 'bundled_3l', amountNetCents: 3_000_000 },
        { channel: 'direct', amountNetCents: 500_000 },
      ]),
    ).toThrow(RangeError);
  });
});
