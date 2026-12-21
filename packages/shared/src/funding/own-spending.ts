// L-money-lines for a campaign's own spending (D-942 O-O, D-948, D-949): what the person's own
// campaign filers spent in a period, by purpose, beside the filers' own summary figures. Spending is
// its own channel (L-29): it is never added to receipts, to spending by others or to another
// channel, and a purpose's subtotal sums that purpose's lines of the one channel only.
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import type { MoneyChannel, OwnSpending } from '../schemas/funding.ts';
import type { ReceiptLink } from '../schemas/record.ts';
import type { TotalsAgreement } from './agreement.ts';
import { sumLikeRows } from './channels.ts';
import { SPEND_CHANNEL, purposeIndex } from './vocab.ts';
import type { SpendChannel, SpendingBasis, SpendingPurpose } from './vocab.ts';

/** One stored spending line of a person's own campaign filer in the period (T-money_spending_lines). */
export type OwnSpendingLineInput = {
  /** The filer the line belongs to: its FEC committee id or its state filer id. */
  filerId: string;
  purpose: SpendingPurpose;
  basis: SpendingBasis;
  amountCents: number;
  count: number;
  /** The filer's itemised spending in the period, every purpose. */
  filerItemisedCents: number;
  /** The filer's own summary figure for the period, or null. */
  secondSourceCents: number | null;
  totalsAgreement: TotalsAgreement;
  through: string | null;
  sourceUrl: string;
};

/** What the lines are rendered for: the person's name and the period. */
export type OwnSpendingContext = { name: string; cycle: number };

/**
 * A conflict outranks a missing second source, which outranks agreement: the fold of the filers'
 * results, so one conflicting filer makes the period a conflict.
 */
const AGREEMENT_RANK: Readonly<Record<TotalsAgreement, number>> = {
  agrees: 0,
  no_second_source: 1,
  conflict: 2,
};

function worse(a: TotalsAgreement, b: TotalsAgreement): TotalsAgreement {
  return AGREEMENT_RANK[b] > AGREEMENT_RANK[a] ? b : a;
}

function assertWhole(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${what} must be a safe integer`);
  }
}

type Filer = {
  itemisedCents: number;
  secondSourceCents: number | null;
  agreement: TotalsAgreement;
};

/** One entry per filer: its itemised total, its summary figure and its stored result. */
function filersOf(lines: readonly OwnSpendingLineInput[]): Map<string, Filer> {
  const filers = new Map<string, Filer>();
  for (const l of lines) {
    const seen = filers.get(l.filerId);
    if (seen === undefined) {
      filers.set(l.filerId, {
        itemisedCents: l.filerItemisedCents,
        secondSourceCents: l.secondSourceCents,
        agreement: l.totalsAgreement,
      });
    } else {
      seen.agreement = worse(seen.agreement, l.totalsAgreement);
    }
  }
  return filers;
}

/** The https link of a stored source URL, or null when it is not one. */
function disbursementLink(stored: string): ReceiptLink | null {
  let parsed: URL;
  try {
    parsed = new URL(stored);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname === '') {
    return null;
  }
  return { label: line('money.link_own_spending', {}), url: stored, host: parsed.host };
}

type PurposeSum = { cents: number; count: number; basis: SpendingBasis };

/** The purposes in display order: cents descending, then the vocabulary's order; not_categorised last. */
function comparePurposes(
  a: [SpendingPurpose, PurposeSum],
  b: [SpendingPurpose, PurposeSum],
): number {
  const aLast = a[0] === 'not_categorised';
  const bLast = b[0] === 'not_categorised';
  if (aLast !== bLast) {
    return aLast ? 1 : -1;
  }
  return b[1].cents - a[1].cents || purposeIndex(a[0]) - purposeIndex(b[0]);
}

/**
 * `MoneyPeriod.ownSpending` (D-942 O-O): the period's lines of the person's own campaign filers,
 * summed by purpose across filers; null when there is no line. `totalCents` is the sum of the
 * filers' itemised totals; `secondSourceCents` the sum of their summary figures, null when any is
 * missing; the agreement is `conflict` when any filer conflicts, `no_second_source` when any has
 * no summary, else `agrees`. A summary above the itemised total gives the not-itemised line; a
 * conflict gives the conflict line, its figures those of the conflicting filers only, so it never
 * sets one filer's itemised payments against another filer's summary.
 */
export function ownSpendingLines(
  lines: readonly OwnSpendingLineInput[],
  ctx: OwnSpendingContext,
): OwnSpending | null {
  if (lines.length === 0) {
    return null;
  }
  for (const l of lines) {
    assertWhole(l.amountCents, 'amountCents');
    assertWhole(l.count, 'count');
    assertWhole(l.filerItemisedCents, 'filerItemisedCents');
    if (l.secondSourceCents !== null) {
      assertWhole(l.secondSourceCents, 'secondSourceCents');
    }
  }
  const filers = filersOf(lines);
  let totalCents = 0;
  let secondSourceCents: number | null = 0;
  let agreement: TotalsAgreement = 'agrees';
  let conflictTotal = 0;
  let conflictSecond = 0;
  for (const filer of filers.values()) {
    totalCents += filer.itemisedCents;
    secondSourceCents =
      secondSourceCents === null || filer.secondSourceCents === null
        ? null
        : secondSourceCents + filer.secondSourceCents;
    agreement = worse(agreement, filer.agreement);
    if (filer.agreement === 'conflict' && filer.secondSourceCents !== null) {
      conflictTotal += filer.itemisedCents;
      conflictSecond += filer.secondSourceCents;
    }
  }

  const purposes = new Map<SpendingPurpose, PurposeSum>();
  for (const l of lines) {
    const sum = purposes.get(l.purpose);
    if (sum === undefined) {
      purposes.set(l.purpose, { cents: l.amountCents, count: l.count, basis: l.basis });
    } else {
      sum.cents += l.amountCents;
      sum.count += l.count;
      // A purpose any filer grouped by its written purpose says so.
      if (l.basis === 'purpose_map') {
        sum.basis = 'purpose_map';
      }
    }
  }
  const ordered = [...purposes.entries()].filter(([, s]) => s.cents > 0).sort(comparePurposes);

  let through: string | null = null;
  for (const l of lines) {
    if (l.through !== null && (through === null || l.through > through)) {
      through = l.through;
    }
  }

  const links: ReceiptLink[] = [];
  const seen = new Set<string>();
  for (const l of [...lines].sort((a, b) =>
    a.filerId < b.filerId ? -1 : a.filerId > b.filerId ? 1 : 0,
  )) {
    if (seen.has(l.sourceUrl)) {
      continue;
    }
    seen.add(l.sourceUrl);
    const link = disbursementLink(l.sourceUrl);
    if (link !== null) {
      links.push(link);
    }
  }

  return {
    heading: line('money.own_spending_heading', {
      name: ctx.name,
      cycle: ctx.cycle,
      totalCents,
    }),
    totalCents,
    secondSourceCents,
    agreement,
    notItemised:
      secondSourceCents !== null && secondSourceCents > totalCents
        ? line('money.own_spending_not_itemised', { cents: secondSourceCents - totalCents })
        : null,
    conflict:
      agreement === 'conflict'
        ? line('money.own_spending_conflict', {
            totalCents: conflictTotal,
            secondSourceCents: conflictSecond,
          })
        : null,
    lines: ordered.map(([purpose, sum]) => ({
      purpose,
      cents: sum.cents,
      count: sum.count,
      basis: sum.basis,
      line: line(
        sum.basis === 'purpose_map' ? 'money.own_spending_line_mapped' : 'money.own_spending_line',
        { purpose, cents: sum.cents, count: sum.count },
      ),
    })),
    through,
    links,
  };
}

/**
 * D-949: one purpose's subtotal, summed by code over that purpose's spending rows of one period,
 * one channel only (L-29). The rows of the purpose are summed by `sumLikeRows` beside a row of the
 * `spend` channel, so a row of any other channel throws `RangeError`; a sum below zero gives 0, as
 * a negative group is written; no row of the purpose gives null.
 */
export function spendPurposeTotal(
  purpose: SpendingPurpose,
  rows: ReadonlyArray<{
    channel: MoneyChannel | SpendChannel;
    amountNetCents: number;
    purpose: SpendingPurpose;
    count: number;
  }>,
  ctx: Parameters<typeof ownSpendingLines>[1],
): RenderedLine | null {
  // The rows are one period's (the period the lines are rendered for); a period is a whole year.
  assertWhole(ctx.cycle, 'cycle');
  const kept = rows.filter((row) => row.purpose === purpose);
  if (kept.length === 0) {
    return null;
  }
  const sum = sumLikeRows([{ channel: SPEND_CHANNEL, amountNetCents: 0 }, ...kept]);
  return line('money.spend_purpose_total', { purpose, amountCents: Math.max(sum, 0) });
}
