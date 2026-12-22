import type { SpendingLineRead, SpendingPayeeRead } from '@citizenrun/db/records';
import type { MoneySpending, SpendingPayeeRow } from '@citizenrun/shared';
import {
  SPENDING_PURPOSES,
  SPEND_CHANNEL,
  purposeIndex,
  spendPurposeTotal,
  spendReportLink,
} from '@citizenrun/shared/funding';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';

// How a person's own campaign spent in a period, as filed (D-948): the organisations paid, one
// row per payee and purpose, under each purpose's subtotal summed by code over its rows (L-29: one
// channel only), and the people paid as one total (D-414 rule 6). Never added to receipts.

type Payee = {
  key: string;
  purpose: SpendingPurpose;
  payeeName: string;
  amountCents: number;
  count: number;
  latestDate: string;
  sourceUrls: string[];
};

function purposeOf(value: string): SpendingPurpose | null {
  return SPENDING_PURPOSES.find((purpose) => purpose === value) ?? null;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** One row per organisation and purpose: the stored rows of several filers joined by code. */
function payeesOf(rows: readonly SpendingPayeeRead[]): Payee[] {
  const joined = new Map<string, Payee>();
  for (const row of [...rows].sort((a, b) => byText(a.key, b.key))) {
    const purpose = purposeOf(row.purpose);
    if (purpose === null) {
      continue;
    }
    const id = `${purpose}|${row.payeeName}`;
    const seen = joined.get(id);
    if (seen === undefined) {
      joined.set(id, {
        key: row.key,
        purpose,
        payeeName: row.payeeName,
        amountCents: row.amountCents,
        count: row.count,
        latestDate: row.latestDate,
        sourceUrls: [row.sourceUrl],
      });
      continue;
    }
    seen.amountCents += row.amountCents;
    seen.count += row.count;
    if (row.latestDate > seen.latestDate) {
      seen.latestDate = row.latestDate;
    }
    if (!seen.sourceUrls.includes(row.sourceUrl)) {
      seen.sourceUrls.push(row.sourceUrl);
    }
  }
  return [...joined.values()];
}

function rowOut(payee: Payee): SpendingPayeeRow {
  return {
    key: payee.key,
    line: line('money.spend_row', {
      payee: payee.payeeName,
      amountCents: payee.amountCents,
      purpose: payee.purpose,
      date: payee.latestDate,
    }),
    links: payee.sourceUrls.flatMap((url) => {
      const link = spendReportLink(url);
      return link === null ? [] : [link];
    }),
  };
}

/** The people paid in the period as one total; null when no line of the period stores one. */
function peopleTotal(lines: readonly SpendingLineRead[]): number | null {
  let total: number | null = null;
  for (const l of lines) {
    if (l.individualPayeesCents !== null) {
      total = (total ?? 0) + l.individualPayeesCents;
    }
  }
  return total;
}

/**
 * `MoneyPeriod.spending` for one period: the payees of the period's own spending lines only, each
 * purpose by its subtotal descending then the vocabulary's order, `not_categorised` last; rows by
 * amount descending, then name. Null when the period has no payee and no people total.
 */
export function spendingOf(
  ctx: { name: string; cycle: number },
  lines: readonly SpendingLineRead[],
  payees: readonly SpendingPayeeRead[],
): MoneySpending | null {
  const periodLines = lines.filter((l) => l.cycle === ctx.cycle);
  const lineKeys = new Set(periodLines.map((l) => l.key));
  const joined = payeesOf(payees.filter((p) => p.cycle === ctx.cycle && lineKeys.has(p.lineKey)));
  const people = peopleTotal(periodLines);
  if (joined.length === 0 && people === null) {
    return null;
  }
  const byPurpose = new Map<SpendingPurpose, Payee[]>();
  for (const payee of joined) {
    byPurpose.set(payee.purpose, [...(byPurpose.get(payee.purpose) ?? []), payee]);
  }
  const purposes = [...byPurpose.entries()].flatMap(([purpose, rows]) => {
    const total = spendPurposeTotal(
      purpose,
      rows.map((row) => ({
        channel: SPEND_CHANNEL,
        amountNetCents: row.amountCents,
        purpose,
        count: row.count,
      })),
      ctx,
    );
    if (total === null) {
      return [];
    }
    const sorted = [...rows].sort(
      (a, b) =>
        b.amountCents - a.amountCents || byText(a.payeeName, b.payeeName) || byText(a.key, b.key),
    );
    const cents = rows.reduce((sum, row) => sum + row.amountCents, 0);
    return [{ purpose, cents, total, rows: sorted.map(rowOut) }];
  });
  purposes.sort((a, b) => {
    const aLast = a.purpose === 'not_categorised';
    const bLast = b.purpose === 'not_categorised';
    if (aLast !== bLast) {
      return aLast ? 1 : -1;
    }
    return b.cents - a.cents || purposeIndex(a.purpose) - purposeIndex(b.purpose);
  });
  return {
    heading: line('money.spend_heading', {}),
    purposes: purposes.map(({ purpose, total, rows }) => ({ purpose, total, rows })),
    people: people === null ? null : line('money.spend_people', { amountCents: people }),
  };
}
