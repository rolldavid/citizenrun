// The per-state campaign-finance adapter contract (PIPE-state-finance, D-324): the ending balance of a
// filer's newest report, with its date, becomes cash facts on the officeholder it names. Cash is never
// computed: nothing in this file adds amounts.
import { nameKey } from '@citizenrun/shared';
import type { AllowedFilingRow, StateCode } from '@citizenrun/shared';
import { nameParts } from '../filings/name-parts.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { RunContext } from '../lib/runner.ts';

/** A filer's ending balance from the newest report (PIPE-state-finance). */
export type FinanceBalance = {
  readonly filerName: string;
  readonly officeText: string;
  readonly endingBalanceCents: number;
  readonly reportDate: string;
  readonly sourceUrl: string;
};

export interface FinanceAdapter {
  readonly id: string;
  readonly state: StateCode;
  /** Ending balances of state-level filers, newest report per filer. */
  balances(ctx: RunContext): AsyncIterable<FinanceBalance>;
  /** Campaign committee registrations (status committee_registered), when the source has them. */
  registrations(ctx: RunContext): AsyncIterable<AllowedFilingRow>;
}

/** A state-level officeholder a balance can match. */
export type OfficeholderRef = {
  /** The officeholders row's source_key. */
  readonly sourceKey: string;
  readonly officeSlug: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  /** True when the holding has no end date. */
  readonly current: boolean;
};

/** Integer cents as dollars with two decimals, by string: `123450` is `1234.50`. */
function dollarsOf(cents: number): string {
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** The quote of a balance's facts (P8-10): the row it was read from. */
export function balanceQuote(b: FinanceBalance): string {
  return `${b.filerName} | ${b.officeText} | period ending ${b.reportDate} | ending balance ${dollarsOf(b.endingBalanceCents)}`;
}

/** The name key of a filer name written last name first. */
function filerKey(filerName: string): string | null {
  const parts = nameParts(filerName, 'last_first');
  return nameKey(parts.first_name, parts.last_name);
}

/**
 * Cash facts (`cash_on_hand_cents`, `cash_as_of`, `cash_source_url`) for each balance that matches
 * exactly one current officeholder of the office its text resolves to, by name key. A balance whose
 * office does not resolve, whose name matches no holder, or whose name matches several holders gives
 * no fact and is counted.
 */
export function balanceFacts(input: {
  readonly balances: readonly FinanceBalance[];
  readonly officeholders: readonly OfficeholderRef[];
  readonly resolveOffice: (officeText: string) => string | null;
  readonly checkedAt: string;
}): {
  readonly facts: readonly Fact[];
  readonly matched: number;
  readonly unmatchedOffice: number;
  readonly unmatchedName: number;
  readonly ambiguous: number;
} {
  const facts: Fact[] = [];
  let matched = 0;
  let unmatchedOffice = 0;
  let unmatchedName = 0;
  let ambiguous = 0;
  for (const balance of input.balances) {
    const officeSlug = input.resolveOffice(balance.officeText);
    if (officeSlug === null) {
      unmatchedOffice++;
      continue;
    }
    const key = filerKey(balance.filerName);
    const holders =
      key === null
        ? []
        : input.officeholders.filter(
            (holder) =>
              holder.current &&
              holder.officeSlug === officeSlug &&
              nameKey(holder.firstName, holder.lastName) === key,
          );
    const [holder] = holders;
    if (holder === undefined) {
      unmatchedName++;
      continue;
    }
    if (holders.length > 1) {
      ambiguous++;
      continue;
    }
    matched++;
    const quote = balanceQuote(balance);
    const values: readonly (readonly [string, number | string])[] = [
      ['cash_on_hand_cents', balance.endingBalanceCents],
      ['cash_as_of', balance.reportDate],
      ['cash_source_url', balance.sourceUrl],
    ];
    for (const [field, value] of values) {
      facts.push(
        FactSchema.parse({
          table: 'officeholders',
          key: holder.sourceKey,
          field,
          value,
          evidence: {
            kind: 'dataset',
            value,
            source_url: balance.sourceUrl,
            quote,
            rule_citation: null,
            checked_at: input.checkedAt,
          },
          origin: 's07-money',
        }),
      );
    }
  }
  return { facts, matched, unmatchedOffice, unmatchedName, ambiguous };
}
