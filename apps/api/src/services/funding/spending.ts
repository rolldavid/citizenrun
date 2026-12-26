import type { SpendingLineRead, SpendingPayeeRead } from '@citizenrun/db/records';
import type { MoneySpending, OwnSpending, SpendingPayeeRow } from '@citizenrun/shared';
import {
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
  /** True when the line names organisations and each with a sum above zero. */
  allNamed: boolean;
};

/** The people a line paid; a total of zero cents covers nobody else's. */
function peopleOf(line: SpendingLineRead): OwnSpendingLineInput['people'] {
  if (line.individualPayeesFew) {
    return 'few';
  }
  return (line.individualPayeesCents ?? 0) > 0 ? 'five_or_more' : 'none';
}

/** A committee of the person in the period, with the filer id its own lines are filed under. */
export type OwnCommittee = { filerId: string | null; name: string };

/**
 * The names a payment of the filer is moved money under: the person's committees less the filer's
 * own name, which many reports give as the payee of what was not itemised further (D-1146).
 */
function otherNamesOf(filerId: string, committees: readonly OwnCommittee[]): Set<string> {
  const names = new Set(committees.map((c) => nameKey(c.name)));
  names.delete('');
  for (const c of committees) {
    if (c.filerId === filerId) {
      names.delete(nameKey(c.name));
    }
  }
  return names;
}

/** A stored line with the organisations it lists, less what moved to the person's other committees. */
function spentLineOf(
  read: SpendingLineRead,
  payees: readonly SpendingPayeeRead[],
  committees: readonly OwnCommittee[],
): SpentLine | null {
  const purpose = purposeOf(read.purpose);
  const basis = oneOf(read.basis, SPENDING_BASES);
  const totalsAgreement = oneOf(read.totalsAgreement, TOTALS_AGREEMENTS);
  if (purpose === null || basis === null || totalsAgreement === null) {
    return null;
  }
  const otherNames = otherNamesOf(read.filerId, committees);
  const ofLine = payees.filter((p) => p.lineKey === read.key && p.cycle === read.cycle);
  const moved = ofLine.filter((p) => otherNames.has(nameKey(p.payeeName)));
  const kept = ofLine.filter((p) => !moved.includes(p));
  const sum = (rows: readonly SpendingPayeeRead[]) =>
    rows.reduce((total, row) => total + row.amountCents, 0);
  return {
    read,
    payees: kept,
    allNamed: ofLine.length > 0 && ofLine.every((p) => p.amountCents > 0),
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
      people: peopleOf(read),
      movedCents: sum(moved),
      movedCount: moved.reduce((total, row) => total + row.count, 0),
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

/** What a line paid beside the organisations it lists. */
const restOf = ({ input }: SpentLine): number =>
  input.amountCents - input.movedCents - input.organisationCents;

/**
 * True when what the lines paid beside their organisations is known to be the people's: every line
 * with a sum of its people adds up. A line that paid fewer than five stores no such sum. A federal one
 * then names its organisations or, where their sums do not fit the line, none of them; a state's file
 * may leave a payee it cannot class, so there it is not known.
 */
function restIsPeoples(lines: readonly SpentLine[], scope: string): boolean {
  return lines.every((l) =>
    l.input.people === 'few'
      ? scope === 'federal' && l.allNamed
      : restOf(l) === (l.read.individualPayeesCents ?? 0),
  );
}

/**
 * The people paid in the period as one total; null when no line stores one. Where a line paid fewer
 * than five people, it is what the total of the campaign's own spending leaves beside the
 * organisations (D-1146), and null when that total is not shown or a payee was left out.
 */
function peopleTotal(
  lines: readonly SpentLine[],
  ownSpending: OwnSpending | null,
  scope: string,
): number | null {
  if (lines.some((l) => hidesFewPeople(l.input))) {
    return ownSpending !== null && restIsPeoples(lines, scope)
      ? lines.reduce((sum, l) => sum + restOf(l), 0)
      : null;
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
 * `MoneyPeriod.ownSpending` and `MoneyPeriod.spending` for one period. A payment to another of the
 * person's own `committees`, by name, is moved money and in neither; the filed category alone never
 * makes it so (D-1146).
 */
export function periodSpendingOf(
  ctx: { name: string; cycle: number; scope: string; committees: readonly OwnCommittee[] },
  lines: readonly SpendingLineRead[],
  payees: readonly SpendingPayeeRead[],
): { ownSpending: OwnSpending | null; spending: MoneySpending | null } {
  const spent = lines.flatMap((read) => {
    const line = read.cycle === ctx.cycle ? spentLineOf(read, payees, ctx.committees) : null;
    return line === null ? [] : [line];
  });
  const ownSpending = ownSpendingLines(
    spent.map((l) => l.input),
    { name: ctx.name, cycle: ctx.cycle },
  );
  return {
    ownSpending,
    spending: payeeGroupsOf(ctx, spent, peopleTotal(spent, ownSpending, ctx.scope)),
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
  people: number | null,
): MoneySpending | null {
  const joined = payeesOf(lines.flatMap((l) => l.payees));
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
