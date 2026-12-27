// L-money-lines for a campaign's own spending (D-942 O-O, D-948, D-949): what the person's own
// campaign filers spent in a period, by purpose, beside the filers' own summary figures. Spending is
// its own channel (L-29): it is never added to receipts, to spending by others or to another
// channel, and a purpose's subtotal sums that purpose's lines of the one channel only. Money moved
// to the person's own other committees is not spent. Beside the organisations paid, no sum here
// covers fewer than five people (INV-75).
import { spendingAgreement } from './own-spending-agreement.ts';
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
  /** What the line's organisations were paid, as the answer lists them beside this line. */
  organisationCents: number;
  /** The people the line paid: none known, fewer than five, or five and more. */
  people: PeoplePaid;
  /** The part that went to the person's own other committees, and its payments. */
  movedCents: number;
  movedCount: number;
};

export type PeoplePaid = 'none' | 'few' | 'five_or_more';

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

type SpentLine = Pick<
  OwnSpendingLineInput,
  'amountCents' | 'movedCents' | 'organisationCents' | 'people'
>;

/** Whether the line less its organisations is what fewer than five people were paid. */
export function hidesFewPeople(l: SpentLine): boolean {
  return l.people === 'few' && l.amountCents - l.movedCents > l.organisationCents;
}

/** Whether a sum of the lines may stand beside their organisations: its rest is nobody's or five people's. */
export function coversFivePeople(lines: readonly SpentLine[]): boolean {
  return !lines.some(hidesFewPeople) || lines.some((l) => l.people === 'five_or_more');
}

type PurposeSum = {
  cents: number;
  count: number;
  basis: SpendingBasis;
  lines: OwnSpendingLineInput[];
};

/**
 * The purposes whose sum may not stand beside their organisations, with the smallest purpose that paid
 * five people or more; empty when every purpose may stand alone.
 */
function purposesToJoin(
  ordered: ReadonlyArray<[SpendingPurpose, PurposeSum]>,
): Set<SpendingPurpose> {
  const joined = new Set(ordered.flatMap(([p, sum]) => (coversFivePeople(sum.lines) ? [] : [p])));
  if (joined.size > 0) {
    const [cover] = ordered
      .filter(([, sum]) => sum.lines.some((l) => l.people === 'five_or_more'))
      .sort((a, b) => a[1].cents - b[1].cents || purposeIndex(a[0]) - purposeIndex(b[0]));
    if (cover !== undefined) {
      joined.add(cover[0]);
    }
  }
  return joined;
}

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
 *
 * Money moved to the person's own other committees is in no purpose and not in `totalCents`. A
 * purpose that paid fewer than five people is in `joined`, with others until the sum covers five
 * people; where no purpose paid five, the whole is null. Where a line paid fewer than five and only
 * some of the filers conflict, the agreement and its line are of the period's sums: a total of some
 * filers beside the purposes of all gives a purpose of theirs away.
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
    assertWhole(l.organisationCents, 'organisationCents');
    assertWhole(l.movedCents, 'movedCents');
    if (l.secondSourceCents !== null) {
      assertWhole(l.secondSourceCents, 'secondSourceCents');
    }
  }
  if (!coversFivePeople(lines)) {
    return null;
  }
  const filers = filersOf(lines);
  let itemisedCents = 0;
  let secondSourceCents: number | null = 0;
  let agreement: TotalsAgreement = 'agrees';
  let conflictTotal = 0;
  let conflictSecond = 0;
  for (const filer of filers.values()) {
    itemisedCents += filer.itemisedCents;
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

  const totalCents = itemisedCents - lines.reduce((sum, l) => sum + l.movedCents, 0);
  const conflicting = (l: OwnSpendingLineInput): boolean =>
    filers.get(l.filerId)?.agreement === 'conflict';
  if (lines.some(hidesFewPeople) && lines.some(conflicting) && !lines.every(conflicting)) {
    // The conflicting filers have no line of their own: the period is judged by its two sums.
    conflictTotal = itemisedCents;
    conflictSecond = secondSourceCents ?? 0;
    agreement = spendingAgreement(itemisedCents, secondSourceCents);
  }

  const purposes = new Map<SpendingPurpose, PurposeSum>();
  for (const l of lines) {
    const cents = l.amountCents - l.movedCents;
    const count = l.count - l.movedCount;
    const sum = purposes.get(l.purpose);
    if (sum === undefined) {
      purposes.set(l.purpose, { cents, count, basis: l.basis, lines: [l] });
    } else {
      sum.cents += cents;
      sum.count += count;
      sum.lines.push(l);
      // A purpose any filer grouped by its written purpose says so.
      if (l.basis === 'purpose_map') {
        sum.basis = 'purpose_map';
      }
    }
  }
  const ordered = [...purposes.entries()].filter(([, s]) => s.cents > 0).sort(comparePurposes);
  const toJoin = purposesToJoin(ordered);
  const joined = ordered.filter(([purpose]) => toJoin.has(purpose));
  const joinedCents = joined.reduce((sum, [, s]) => sum + s.cents, 0);
  const joinedCount = joined.reduce((sum, [, s]) => sum + s.count, 0);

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
      secondSourceCents !== null && secondSourceCents > itemisedCents
        ? line('money.own_spending_not_itemised', { cents: secondSourceCents - itemisedCents })
        : null,
    conflict:
      agreement === 'conflict'
        ? line('money.own_spending_conflict', {
            totalCents: conflictTotal,
            secondSourceCents: conflictSecond,
          })
        : null,
    joined:
      joined.length === 0
        ? null
        : {
            purposes: joined.map(([purpose]) => purpose),
            cents: joinedCents,
            count: joinedCount,
            line: line('money.own_spending_joined', { cents: joinedCents, count: joinedCount }),
          },
    lines: ordered
      .filter(([purpose]) => !toJoin.has(purpose))
      .map(([purpose, sum]) => ({
        purpose,
        cents: sum.cents,
        count: sum.count,
        basis: sum.basis,
        line: line(
          sum.basis === 'purpose_map'
            ? 'money.own_spending_line_mapped'
            : 'money.own_spending_line',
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
