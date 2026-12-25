// L-money-lines: money.state_summary, the shares of a state period's receipts by the categories
// the campaign filed, and money.state_total, the total alone where those shares cannot be said. The
// total comes from the person-cycle row, never from summing state rows.
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import { ROW_FLOOR_CENTS } from './constants.ts';

export type StateSummaryInput = {
  personName: string;
  agency: string | null;
  windowFrom: string | null;
  windowTo: string | null;
  totalReceiptsCents: number | null;
  committeeMoneyCents: number | null;
  individualItemisedCents: number | null;
  typeBreakdown: ReadonlyArray<{ fecKind: string; cents: number }> | null;
};

const PARTY_KIND = 'party';

/** What the plain total sentence reads. */
export type StateTotalInput = Pick<
  StateSummaryInput,
  'personName' | 'agency' | 'windowFrom' | 'windowTo' | 'totalReceiptsCents'
>;

function share(part: number, total: number): number {
  return roundHalfAwayFromZero((part * 10_000) / total);
}

/** money.state_summary for a state period; null without a filed party and caucus category or any fact the line prints. */
export function stateSummaryLine(i: StateSummaryInput): RenderedLine | null {
  // A party share the state did not file is never printed, not even as 0%: with no party entry
  // there is no line, decided before any share is computed.
  if (i.typeBreakdown === null) {
    return null;
  }
  const partyEntries = i.typeBreakdown.filter((e) => e.fecKind === PARTY_KIND);
  if (partyEntries.length === 0) {
    return null;
  }
  const { agency, windowFrom, windowTo, totalReceiptsCents, committeeMoneyCents } = i;
  const individualCents = i.individualItemisedCents;
  if (
    agency === null ||
    windowFrom === null ||
    windowTo === null ||
    totalReceiptsCents === null ||
    committeeMoneyCents === null ||
    individualCents === null ||
    totalReceiptsCents <= 0
  ) {
    return null;
  }
  const partyCents = partyEntries.reduce((sum, e) => sum + e.cents, 0);
  const orgCents = committeeMoneyCents - partyCents;
  if (orgCents < 0 || partyCents < 0 || individualCents < 0) {
    // A share of a negative part is not a fact.
    return null;
  }
  return line('money.state_summary', {
    from: windowFrom,
    to: windowTo,
    name: i.personName,
    totalCents: totalReceiptsCents,
    agency,
    orgBp: share(orgCents, totalReceiptsCents),
    partyBp: share(partyCents, totalReceiptsCents),
    individualsBp: share(individualCents, totalReceiptsCents),
    floorCents: ROW_FLOOR_CENTS,
  });
}

/** money.state_total: the total a campaign reported, with no share; null without any fact it prints. */
export function stateTotalLine(i: StateTotalInput): RenderedLine | null {
  const { agency, windowFrom, windowTo, totalReceiptsCents } = i;
  if (
    agency === null ||
    windowFrom === null ||
    windowTo === null ||
    totalReceiptsCents === null ||
    totalReceiptsCents <= 0
  ) {
    return null;
  }
  return line('money.state_total', {
    from: windowFrom,
    to: windowTo,
    name: i.personName,
    totalCents: totalReceiptsCents,
    agency,
  });
}
