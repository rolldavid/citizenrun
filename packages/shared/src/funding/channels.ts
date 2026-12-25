// L-money-channels: the channel list, its order, and the group each row sits in.
// Channels are never added to each other: sumLikeRows is the only summing function of this folder.
import { assertNever } from '../errors.ts';
import type { MoneyChannel, MoneyGroupName, RecipientKind } from '../schemas/funding.ts';
import type { SpendChannel } from './vocab.ts';

export const MONEY_CHANNELS = [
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
] as const satisfies readonly MoneyChannel[];

export const SPENDING_CHANNELS = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
] as const satisfies readonly MoneyChannel[];

/**
 * The channels of the `others` group (D-1117): the federal spending channels and a state's
 * independent spending. A state row has a state filer as its recipient and no filer or comparison
 * row, so the two lists are never exchanged.
 */
export const OUTSIDE_CHANNELS = [
  ...SPENDING_CHANNELS,
  'state_ie',
] as const satisfies readonly MoneyChannel[];

const SPENDING: ReadonlySet<MoneyChannel> = new Set(SPENDING_CHANNELS);
const OUTSIDE: ReadonlySet<MoneyChannel> = new Set(OUTSIDE_CHANNELS);

/** True for the federal channels of spending by others. */
export function isSpendingChannel(c: MoneyChannel): boolean {
  return SPENDING.has(c);
}

/** True for every channel of the `others` group, federal or a state's. */
export function isOutsideChannel(c: MoneyChannel): boolean {
  return OUTSIDE.has(c);
}

/** Position of a channel in the published order. */
export function channelIndex(c: MoneyChannel): number {
  const order: readonly MoneyChannel[] = MONEY_CHANNELS;
  const index = order.indexOf(c);
  if (index < 0) {
    throw new RangeError(`unknown money channel: ${c}`);
  }
  return index;
}

/** The group a row is shown under. */
export function groupOf(channel: MoneyChannel, recipientKind: RecipientKind): MoneyGroupName {
  if (OUTSIDE.has(channel)) {
    return 'others';
  }
  if (channel === 'direct' || channel === 'earmarked_through') {
    if (recipientKind === 'campaign') {
      return channel === 'direct' ? 'campaign' : 'earmarked';
    }
    if (recipientKind === 'leadership_pac') {
      return 'leadership';
    }
    if (channel === 'earmarked_through') {
      return 'jfc';
    }
  } else if (recipientKind === 'campaign') {
    if (channel === 'via_jfc' || channel === 'jfc_transfer') {
      return 'jfc';
    }
    if (channel === 'bundled_3l') {
      return 'bundled';
    }
    if (channel === 'state_direct') {
      return 'state';
    }
  }
  throw new RangeError(`no group for channel ${channel} with recipient kind ${recipientKind}`);
}

/**
 * The sum of rows of one channel; throws RangeError when given two channels. A campaign's own
 * spending (`spend`, D-949) is summed by the same rule.
 */
export function sumLikeRows(
  rows: ReadonlyArray<{ channel: MoneyChannel | SpendChannel; amountNetCents: number }>,
): number {
  const first = rows[0];
  if (first === undefined) {
    return 0;
  }
  let total = 0;
  for (const row of rows) {
    if (row.channel !== first.channel) {
      throw new RangeError(`rows of ${first.channel} and ${row.channel} are never added together`);
    }
    total += row.amountNetCents;
  }
  return total;
}

function storedKind(channel: MoneyChannel, stored: RecipientKind | null): RecipientKind {
  if (stored === null) {
    throw new RangeError(`a ${channel} row has a recipient kind`);
  }
  return stored;
}

/** MoneyRow.recipientKind: the stored kind, or 'campaign' for a spending row (stored null). */
export function rowRecipientKind(
  channel: MoneyChannel,
  stored: RecipientKind | null,
): RecipientKind {
  if (SPENDING.has(channel)) {
    return 'campaign';
  }
  if (channel === 'state_ie') {
    // A state spending row stores no recipient kind, like a federal spending row.
    return stored ?? 'campaign';
  }
  return storedKind(channel, stored);
}

/** The kind E-FND-02 matches a row on: 'jfc' for via_jfc and jfc_transfer, 'campaign' for a spending row, else the stored kind. */
export function listRecipientKind(
  channel: MoneyChannel,
  stored: RecipientKind | null,
): RecipientKind {
  if (channel === 'via_jfc' || channel === 'jfc_transfer') {
    return 'jfc';
  }
  return rowRecipientKind(channel, stored);
}

/** MoneyGroup.showAll's query for a group. */
export function showAllQuery(group: MoneyGroupName): {
  channels: MoneyChannel[];
  recipientKind: RecipientKind;
} {
  switch (group) {
    case 'campaign':
      return { channels: ['direct'], recipientKind: 'campaign' };
    case 'earmarked':
      return { channels: ['earmarked_through'], recipientKind: 'campaign' };
    case 'others':
      return { channels: [...OUTSIDE_CHANNELS], recipientKind: 'campaign' };
    case 'leadership':
      return { channels: ['direct', 'earmarked_through'], recipientKind: 'leadership_pac' };
    case 'jfc':
      return { channels: ['earmarked_through', 'via_jfc', 'jfc_transfer'], recipientKind: 'jfc' };
    case 'bundled':
      return { channels: ['bundled_3l'], recipientKind: 'campaign' };
    case 'state':
      return { channels: ['state_direct'], recipientKind: 'campaign' };
    default:
      return assertNever(group);
  }
}
