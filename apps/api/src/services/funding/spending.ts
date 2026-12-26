import type { SpendingLineRead, SpendingPayeeRead } from '@citizenrun/db/records';
import type { MoneySpending, OwnSpending, SpendingPayeeRow } from '@citizenrun/shared';
import {
  OWN_TRANSFER_SCOPES,
  SPENDING_BASES,
  SPENDING_PURPOSES,
  SPEND_CHANNEL,
  TOTALS_AGREEMENTS,
  hidesFewPeople,
  ownSpendingLines,
  purposeIndex,
  spendPurposeTotal,
  spendReportLink,
} from '@citizenrun/shared/funding';
import type { OwnSpendingLineInput, SpendingPurpose } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';

// How a person's own campaign spent in a period, as filed (D-948): the organisations paid, one
// row per payee and purpose, under each purpose's subtotal summed by code over its rows (L-29: one
// channel only), and the people paid as one total (D-414 rule 6). Never added to receipts. Beside it
// the sums by purpose of everyone paid (D-942 O-O). Both are built here together, from the same rows,
// so that they keep to the five rule side by side (INV-75), and money moved to the person's own other
// committees is in neither.

type Payee = {
  key: string;
  purpose: SpendingPurpose;
  payeeName: string;
  amountCents: number;
  count: number;
  latestDate: string;
  sourceUrls: string[];
};

function oneOf<T extends string>(value: string, list: readonly T[]): T | null {
  return list.find((item) => item === value) ?? null;
}

function purposeOf(value: string): SpendingPurpose | null {
  return oneOf(value, SPENDING_PURPOSES);
}

/** A committee's name without case, accents and punctuation, as two filings may spell it. */
function nameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

type SpentLine = {
  read: SpendingLineRead;
  input: OwnSpendingLineInput;
  payees: SpendingPayeeRead[];
};

/** The people a line paid; a total of zero cents covers nobody else's. */
function peopleOf(line: SpendingLineRead): OwnSpendingLineInput['people'] {
  if (line.individualPayeesFew) {
    return 'few';
  }
  return (line.individualPayeesCents ?? 0) > 0 ? 'five_or_more' : 'none';
}

/** A stored line with the organisations it lists, less what moved to the person's own committees. */
function spentLineOf(
  read: SpendingLineRead,
  payees: readonly SpendingPayeeRead[],
  scope: string,
  ownNames: ReadonlySet<string>,
): SpentLine | null {
  const purpose = purposeOf(read.purpose);
  const basis = oneOf(read.basis, SPENDING_BASES);
  const totalsAgreement = oneOf(read.totalsAgreement, TOTALS_AGREEMENTS);
  if (purpose === null || basis === null || totalsAgreement === null) {
    return null;
  }
  const ofLine = payees.filter((p) => p.lineKey === read.key && p.cycle === read.cycle);
  const ownTransfers =
    purpose === 'transfers' && basis === 'filed_code' && OWN_TRANSFER_SCOPES.includes(scope);
  const people = peopleOf(read);
  const wholeMoved = ownTransfers && people === 'none';
  const moved = ofLine.filter((p) => ownTransfers || ownNames.has(nameKey(p.payeeName)));
  const kept = ofLine.filter((p) => !moved.includes(p));
  const sum = (rows: readonly SpendingPayeeRead[]) =>
    rows.reduce((total, row) => total + row.amountCents, 0);
  return {
    read,
    payees: kept,
    input: {
      filerId: read.filerId,
      purpose,
      basis,
      amountCents: read.amountCents,
      count: read.count,
      filerItemisedCents: read.filerItemisedCents,
      secondSourceCents: read.secondSourceCents,
      totalsAgreement,
      through: read.through,
      sourceUrl: read.sourceUrl,
      organisationCents: sum(kept),
      people,
      movedCents: wholeMoved ? read.amountCents : sum(moved),
      movedCount: wholeMoved ? read.count : moved.reduce((total, row) => total + row.count, 0),
    },
  };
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

/**
 * The people paid in the period as one total; null when no line stores one, and when a line paid
 * fewer than five (INV-75).
 */
function peopleTotal(lines: readonly SpentLine[]): number | null {
  if (lines.some((l) => hidesFewPeople(l.input))) {
    return null;
  }
  let total: number | null = null;
  for (const { read } of lines) {
    if (read.individualPayeesCents !== null) {
      total = (total ?? 0) + read.individualPayeesCents;
    }
  }
  return total;
}

/**
 * `MoneyPeriod.ownSpending` and `MoneyPeriod.spending` for one period. `ownNames` are the names of
 * the person's own committees: a payment to one of them, or under a code filed only for such
 * transfers, is moved money and in neither.
 */
export function periodSpendingOf(
  ctx: { name: string; cycle: number; scope: string; ownNames: readonly string[] },
  lines: readonly SpendingLineRead[],
  payees: readonly SpendingPayeeRead[],
): { ownSpending: OwnSpending | null; spending: MoneySpending | null } {
  const names = new Set(ctx.ownNames.map(nameKey).filter((name) => name !== ''));
  const spent = lines.flatMap((read) => {
    const line = read.cycle === ctx.cycle ? spentLineOf(read, payees, ctx.scope, names) : null;
    return line === null ? [] : [line];
  });
  return {
    ownSpending: ownSpendingLines(
      spent.map((l) => l.input),
      { name: ctx.name, cycle: ctx.cycle },
    ),
    spending: payeeGroupsOf(ctx, spent),
  };
}

/**
 * The organisations of the period's lines: each purpose by its subtotal descending then the
 * vocabulary's order, `not_categorised` last; rows by amount descending, then name. Null when the
 * period has no payee and no people total.
 */
function payeeGroupsOf(
  ctx: { name: string; cycle: number },
  lines: readonly SpentLine[],
): MoneySpending | null {
  const joined = payeesOf(lines.flatMap((l) => l.payees));
  const people = peopleTotal(lines);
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
