// L-money-row-order: rows by channel, then by FEC committee id; which rows are listed; the short lists.
import { assertNever } from '../errors.ts';
import type { ElectionCode, MoneyChannel, MoneyGroupName } from '../schemas/funding.ts';
import { channelIndex } from './channels.ts';
import { ROW_FLOOR_CENTS } from './constants.ts';
import type { RowOrderKey, ShortListRow } from './types.ts';

export { ROW_FLOOR_CENTS };
/** Direct rows of $10,000 or more are short-listed. */
export const SHORT_LIST_DIRECT_MIN_CENTS = 1_000_000;
/** The first 10 direct rows. */
export const SHORT_LIST_DIRECT_MAX = 10;
/** Spending rows of $10,000 or more are short-listed. */
export const SHORT_LIST_SPENDING_MIN_CENTS = 1_000_000;
export const ELECTION_ORDER: readonly ElectionCode[] = [
  'primary',
  'general',
  'runoff',
  'special',
  'convention',
  'other',
];

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Published order: channel, giving committee's FEC id (null last), election (null first), key. */
export function compareRows(a: RowOrderKey, b: RowOrderKey): number {
  const byChannel = channelIndex(a.channel) - channelIndex(b.channel);
  if (byChannel !== 0) return byChannel;
  if (a.committeeFecId !== b.committeeFecId) {
    if (a.committeeFecId === null) return 1;
    if (b.committeeFecId === null) return -1;
    return compareText(a.committeeFecId, b.committeeFecId);
  }
  const ea = a.election === null ? -1 : ELECTION_ORDER.indexOf(a.election);
  const eb = b.election === null ? -1 : ELECTION_ORDER.indexOf(b.election);
  if (ea !== eb) return ea - eb;
  return compareText(a.key, b.key);
}

/** True when the row is listed at all: a small group, a positive net, or a direct void with nothing net in the period. */
export function isListed(r: {
  channel: MoneyChannel;
  amountNetCents: number | null;
  voidsUnloadedCents: number | null;
  smallGroup: boolean;
}): boolean {
  if (r.smallGroup) return true;
  if (r.amountNetCents !== null && r.amountNetCents > 0) return true;
  return r.channel === 'direct' && r.voidsUnloadedCents !== null && r.voidsUnloadedCents > 0;
}

function atLeast(r: ShortListRow, cents: number): boolean {
  return r.amountNetCents !== null && r.amountNetCents >= cents;
}

function firstDirect(sorted: readonly ShortListRow[]): ShortListRow[] {
  return sorted
    .filter((r) => r.channel === 'direct' && atLeast(r, SHORT_LIST_DIRECT_MIN_CENTS))
    .slice(0, SHORT_LIST_DIRECT_MAX);
}

function earmarkedFromFloor(r: ShortListRow): boolean {
  return r.channel === 'earmarked_through' && (r.smallGroup || atLeast(r, ROW_FLOOR_CENTS));
}

/** The group's short list, in published order, from the group's listed rows. A held row is selected by its stored amount. */
export function shortList(group: MoneyGroupName, rows: readonly ShortListRow[]): ShortListRow[] {
  const sorted = [...rows].sort(compareRows);
  switch (group) {
    case 'campaign':
      return firstDirect(sorted);
    case 'earmarked':
      return sorted.filter(earmarkedFromFloor);
    case 'others':
      return sorted.filter((r) => atLeast(r, SHORT_LIST_SPENDING_MIN_CENTS));
    case 'leadership': {
      const chosen = new Set<ShortListRow>([
        ...firstDirect(sorted),
        ...sorted.filter(earmarkedFromFloor),
      ]);
      return sorted.filter((r) => chosen.has(r));
    }
    case 'jfc':
      return sorted.filter((r) => atLeast(r, ROW_FLOOR_CENTS));
    case 'bundled':
    case 'state':
      throw new RangeError(`the ${group} group has no short list yet`);
    default:
      return assertNever(group);
  }
}
