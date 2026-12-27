import type { Db, Tx } from '@citizenrun/db';
import {
  categoryBreakdownsFor,
  personCycles,
  personLinks,
  receiptsThroughLinks,
  stateReceiptsThroughLinks,
} from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import { ApiError, MoneyChannelSchema, RecipientKindSchema } from '@citizenrun/shared';
import type { MoneyChannel, MoneyRow, MoneyRowPage, RecipientKind } from '@citizenrun/shared';
import {
  compareRows,
  ELECTION_ORDER,
  isOutsideChannel,
  listRecipientKind,
  MONEY_CHANNELS,
  channelIndex,
} from '@citizenrun/shared/funding';
import type { RowOrderKey } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { loadDisputedPeriods, withShownFigures } from './disputed.ts';
import { shownPassedOn } from './passed-on.ts';
import {
  loadChangesFor,
  platformEntities,
  platformTotalsOf,
  reachOf,
  resolveMoneyPerson,
  stateReachOf,
} from './person-money.ts';
import { coverageOf, spendingSpanOf } from './figures.ts';
import { applyRaceRule } from './race.ts';
import { buildPeriodRows } from './rows.ts';
import type { FundingReadContext, PeriodPerson, PeriodReceipt, PeriodRow } from './rows.ts';
import { answeredScope, logUnknownAgency, personMoneyScopes, scopeFacts } from './scopes.ts';

// E-FND-02: every listed row of a person in one period, channel list and recipient kind, in the
// published order, rows under the floor included. A person's rows of one period are at most a few
// thousand, so the filtered list is built in memory and the cursor is a keyset over it.

const FEDERAL = 'federal';

/** The cursor of E-FND-02: channel index, giving committee's FEC id or '', state donor name or '' (16), election index or -1, row key. */
const OrderCursorSchema = z.object({
  c: z
    .number()
    .int()
    .min(0)
    .max(MONEY_CHANNELS.length - 1),
  f: z.string().regex(/^(C\d{8})?$/),
  n: z.string().max(300).optional(),
  e: z
    .number()
    .int()
    .min(-1)
    .max(ELECTION_ORDER.length - 1),
  k: z.string().min(1).max(300),
});

// A full order key can exceed L-cursor's limit. The ASCII receipt key locates the row
// in the request's listed rows without truncating the donor name or the tie-breaker.
const ReceiptCursorSchema = z.strictObject({ receipt: OrderCursorSchema.shape.k });
const MoneyRowCursorSchema = z.union([OrderCursorSchema, ReceiptCursorSchema]);
type MoneyRowCursor = z.infer<typeof MoneyRowCursorSchema>;

function orderKeyOf(cursor: MoneyRowCursor, rows: readonly PeriodRow[]): RowOrderKey {
  if ('receipt' in cursor) {
    const anchor = rows.find((r) => r.order.key === cursor.receipt);
    if (anchor === undefined) {
      throw new ApiError('invalid_cursor');
    }
    return anchor.order;
  }
  const channel = MONEY_CHANNELS[cursor.c] ?? 'direct';
  // A cursor issued before the name key reads `n` as '': right for every federal row.
  const donorName = cursor.n ?? '';
  return {
    channel,
    committeeFecId: cursor.f === '' ? null : cursor.f,
    election: cursor.e === -1 ? null : (ELECTION_ORDER[cursor.e] ?? null),
    key: cursor.k,
    donorName: donorName === '' ? null : donorName,
  };
}

function cursorOf(order: RowOrderKey): string {
  const cursor = encodeCursor(OrderCursorSchema, {
    c: channelIndex(order.channel),
    f: order.committeeFecId ?? '',
    n: order.donorName ?? '',
    e: order.election === null ? -1 : ELECTION_ORDER.indexOf(order.election),
    k: order.key,
  });
  return cursor.length <= 512 ? cursor : encodeCursor(ReceiptCursorSchema, { receipt: order.key });
}

function keptKind(channel: string, stored: string | null, wanted: RecipientKind): boolean {
  const parsedChannel = MoneyChannelSchema.safeParse(channel);
  const parsedKind = RecipientKindSchema.nullable().safeParse(stored);
  if (!parsedChannel.success || !parsedKind.success) {
    return false;
  }
  try {
    return listRecipientKind(parsedChannel.data, parsedKind.data) === wanted;
  } catch {
    return false; // a contribution row with no recipient kind, which the database refuses
  }
}

/** The rows as the period's own answer gives them: gifts passed on without an amount where it has none. */
async function rowsAsShown(
  tx: Db | Tx,
  ctx: FundingReadContext,
  person: PeriodPerson,
  stored: MoneyPersonCycleRow,
  rows: PeriodRow[],
): Promise<PeriodRow[]> {
  if (!rows.some(({ row }) => row.channel === 'earmarked_through' && row.amountCents !== null)) {
    return rows;
  }
  const { scope, cycle } = stored;
  const [disputed, sources, platforms] = await Promise.all([
    loadDisputedPeriods(tx, { personIds: [person.id], scopes: [scope] }),
    categoryBreakdownsFor(tx, { personId: person.id, scope, cycle }),
    platformEntities(tx, [stored]),
  ]);
  const [pc] = withShownFigures([stored], disputed);
  if (pc === undefined || disputed.figures(stored)) {
    return rows; // none of the period's own sums is given
  }
  return shownPassedOn(pc, disputed.fewGivers(stored), {
    rows,
    platforms: platformTotalsOf(ctx, person.key, pc, platforms),
    sources,
  }).rows;
}

/** E-FND-02: one page of a person's rows; `not_found` as E-FND-01, and for a period that is not the person's. */
export async function buildMoneyRowPage(
  tx: Db | Tx,
  ctx: FundingReadContext,
  personRef: string,
  query: {
    cycle: number;
    channels: readonly MoneyChannel[];
    recipientKind: RecipientKind;
    committees: readonly string[] | null;
    scope?: string | undefined;
    cursor: string | null;
    limit: number;
  },
): Promise<MoneyRowPage | 'not_found'> {
  const after = query.cursor === null ? null : decodeCursor(MoneyRowCursorSchema, query.cursor);
  if (!fundingShown(ctx, FEDERAL)) {
    return 'not_found';
  }
  // The scope is not loaded.
  if (query.scope !== undefined && !fundingShown(ctx, query.scope)) {
    return 'not_found';
  }
  const person = await resolveMoneyPerson(tx, personRef);
  if (person === null) {
    return 'not_found';
  }
  const scope = answeredScope(await personMoneyScopes(tx, ctx, person.id), query.scope ?? null);
  if (!fundingShown(ctx, scope)) {
    return 'not_found';
  }
  const facts = await scopeFacts(tx, scope);
  if (facts === null) {
    return 'not_found';
  }
  const cycles = await applyRaceRule(tx, await personCycles(tx, person.id, scope));
  const pc = cycles.find((c) => c.cycle === query.cycle);
  if (pc === undefined) {
    return 'not_found';
  }
  const coverage = coverageOf(pc.coverage);
  if (coverage !== 'covered' && coverage !== 'no_report') {
    return { items: [], nextCursor: null };
  }
  // A campaign with no report of its own has only the rows of what others spent.
  const channels =
    coverage === 'covered' ? query.channels : query.channels.filter((c) => isOutsideChannel(c));
  logUnknownAgency(ctx.log, facts);
  const links = await personLinks(tx, person.id, scope, [pc.cycle]);
  const found: readonly PeriodReceipt[] = facts.isState
    ? await stateReceiptsThroughLinks(tx, scope, stateReachOf(links), channels)
    : await receiptsThroughLinks(tx, reachOf(links), channels);
  const receipts = found.filter((r) => keptKind(r.channel, r.recipientKind, query.recipientKind));
  const changes = await loadChangesFor(tx, links, receipts, []);
  const built = await buildPeriodRows(tx, ctx, {
    person,
    cycle: pc.cycle,
    electionsInCycle: facts.isState ? null : pc.electionsInCycle,
    links,
    receipts,
    changes,
    scope: facts,
    stateWindow: spendingSpanOf(pc, facts),
  });
  const committees = query.committees === null ? null : new Set(query.committees);
  const shown = await rowsAsShown(tx, ctx, person, pc, built.rows);
  const eligible = shown.filter((r) => committees === null || committees.has(r.row.committee.key));
  const start = after === null ? null : orderKeyOf(after, eligible);
  const listed = eligible
    .sort((a, b) => compareRows(a.order, b.order))
    .filter((r) => start === null || compareRows(r.order, start) > 0);
  const page = listed.slice(0, query.limit);
  const last = page.at(-1);
  const items: MoneyRow[] = page.map((r) => r.row);
  return {
    items,
    nextCursor: listed.length > query.limit && last !== undefined ? cursorOf(last.order) : null,
  };
}
