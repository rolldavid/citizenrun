// The per-state campaign-finance adapter contract (PIPE-state-finance, D-324): the ending balance of a
// filer's newest report, with its date, becomes cash facts on the officeholder it names, state-level
// or local. Cash is never computed: nothing in this file adds amounts.
import { IsoDateSchema, nameKey, nameKeyReadings } from '@citizenrun/shared';
import type { AllowedFilingRow, StateCode } from '@citizenrun/shared';
import { nameParts } from '../filings/name-parts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { RunContext } from '../lib/runner.ts';

/** A filer's ending balance (and optional four-figure period summary) from the newest report (PIPE-state-finance, DN-230). */
export type FinanceBalance = {
  readonly filerName: string;
  readonly officeText: string;
  readonly endingBalanceCents: number;
  readonly reportDate: string;
  readonly sourceUrl: string;
  /** Optional beginning balance for the period in cents; when set with raised & spent, four figures must balance. */
  readonly openingBalanceCents?: number | null;
  /** Optional period receipts / raised in cents. */
  readonly raisedCents?: number | null;
  /** Optional period expenditures / spent in cents. */
  readonly spentCents?: number | null;
  /** Optional ISO period start date (`YYYY-MM-DD`). */
  readonly periodFrom?: string | null;
  /** Optional disclosure of whether loans received stand inside `raisedCents`. */
  readonly loansIncludedInRaised?: boolean | null;
  /** Optional disclosure of whether carry-forward funds stand inside `raisedCents`. */
  readonly carryForwardIncludedInRaised?: boolean | null;
};

/**
 * Verifies the four-figure identity (`opening + raised - spent === ending`) when a `FinanceBalance`
 * provides opening, raised, and spent figures. Any imbalance beyond `toleranceCents` (default 0)
 * fails so the report is held instead of published.
 */
export function checkFinanceBalanceFourFigures(
  balance: Pick<
    FinanceBalance,
    'openingBalanceCents' | 'raisedCents' | 'spentCents' | 'endingBalanceCents'
  >,
  toleranceCents = 0,
):
  | { readonly ok: true; readonly checked: boolean }
  | {
      readonly ok: false;
      readonly expectedClosingCents: number;
      readonly actualClosingCents: number;
      readonly diffCents: number;
    } {
  const opening = balance.openingBalanceCents ?? null;
  const raised = balance.raisedCents ?? null;
  const spent = balance.spentCents ?? null;
  if (opening === null || raised === null || spent === null) {
    return { ok: true, checked: false };
  }
  if (
    !Number.isSafeInteger(opening) ||
    !Number.isSafeInteger(raised) ||
    !Number.isSafeInteger(spent) ||
    spent < 0
  ) {
    return {
      ok: false,
      expectedClosingCents: Number.NaN,
      actualClosingCents: balance.endingBalanceCents,
      diffCents: Number.NaN,
    };
  }
  const expected = opening + raised - spent;
  const diff = balance.endingBalanceCents - expected;
  if (Math.abs(diff) > toleranceCents) {
    return {
      ok: false,
      expectedClosingCents: expected,
      actualClosingCents: balance.endingBalanceCents,
      diffCents: diff,
    };
  }
  return { ok: true, checked: true };
}

/** A balance tagged with the id of the source that gave it; a balance without one is its own source ''. */
export type SourcedBalance = FinanceBalance & { readonly sourceId?: string };

/** A finance dataset's stored edition: the edition, the object it is read from and its URL (each registered adapter's `ensureEdition` gives it). */
export type FinanceEdition = {
  readonly edition: string;
  readonly objectKey: string;
  readonly sourceUrl: string;
};

export interface FinanceAdapter {
  readonly id: string;
  readonly state: StateCode;
  /** Ending balances of the filers the file covers, newest report per filer. */
  balances(ctx: RunContext): AsyncIterable<FinanceBalance>;
  /** Campaign committee registrations (status committee_registered), when the source has them. */
  registrations(ctx: RunContext): AsyncIterable<AllowedFilingRow>;
}

/** An officeholder a balance can match, of a state-level or a local office. */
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

const PAREN_BALLOT = /\(([^()]+)\)/u;

/**
 * Normalized exact first + last name keys for a filer name, supporting both "Last, First" and
 * "First Last" formats, two-part surnames, and parenthetical ballot names of two or more words.
 */
export function filerNameKeys(filerName: string): readonly string[] {
  const keys = new Set<string>();
  const add = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return;
    }
    const format = trimmed.includes(',') ? 'last_first' : 'first_last';
    const parts = nameParts(trimmed, format);
    if (parts.first_name !== null && parts.last_name !== null) {
      for (const reading of nameKeyReadings({
        first: parts.first_name,
        middle: parts.middle_name,
        last: parts.last_name,
      })) {
        keys.add(reading);
      }
      return;
    }
    const fallback = nameKey(parts.first_name, parts.last_name);
    if (fallback !== null) {
      keys.add(fallback);
    }
  };
  const paren = PAREN_BALLOT.exec(filerName);
  if (paren !== null) {
    const base = filerName.replace(paren[0], ' ').replace(/\s+/gu, ' ').trim();
    add(base);
    const ballot = (paren[1] ?? '').trim();
    if (ballot.split(/\s+/u).filter(Boolean).length >= 2) {
      add(ballot);
    }
  } else {
    add(filerName);
  }
  return [...keys];
}

/** Normalized exact first + last name keys for an officeholder row. */
function holderNameKeys(
  holder: Pick<OfficeholderRef, 'firstName' | 'lastName'>,
): readonly string[] {
  const plain = nameKey(holder.firstName, holder.lastName);
  if (holder.firstName === null || holder.lastName === null) {
    return plain === null ? [] : [plain];
  }
  return nameKeyReadings({ first: holder.firstName, middle: null, last: holder.lastName });
}

function isValidReportDate(date: string): boolean {
  if (!IsoDateSchema.safeParse(date).success) {
    return false;
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function sourceOf(balance: SourcedBalance): string {
  return balance.sourceId ?? '';
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The most other amounts a conflict row lists (ConflictRowSchema). */
const CONFLICT_OTHERS_MAX = 5;

/** One holder's balances of one period end whose amounts differ: the amount written and the others. */
export type CashDisagreement = {
  readonly holderKey: string;
  readonly chosen: SourcedBalance;
  readonly others: readonly SourcedBalance[];
};

/**
 * The conflict rows of `reports/conflicts/s07-money/<ST>.ndjson.gz` (ConflictRowSchema, D-944): per
 * holder, the amount written (`chosen`, the state authority's) and each other source's amount of the
 * same period end, with the quote of the row it was read from. Amounts are integer cents as strings.
 */
export function cashConflicts(
  disagreements: readonly CashDisagreement[],
  checkedAt: string,
): ConflictRow[] {
  return disagreements.map((entry) => ({
    table: 'officeholders',
    row_key: entry.holderKey,
    field: 'cash_on_hand_cents',
    chosen: {
      value: String(entry.chosen.endingBalanceCents),
      source_url: entry.chosen.sourceUrl,
      checked_at: checkedAt,
    },
    others: entry.others.slice(0, CONFLICT_OTHERS_MAX).map((other) => ({
      value: String(other.endingBalanceCents),
      source_url: other.sourceUrl,
      quote: balanceQuote(other),
      checked_at: checkedAt,
    })),
  }));
}

/**
 * The balance whose amount is written among one holder's balances of one period end: the first
 * balance of the first source in `authority` that gave one, else the first balance of the source
 * whose id sorts first, so the choice never depends on file order across sources.
 */
function chosenBalance(
  balances: readonly SourcedBalance[],
  authority: readonly string[],
): SourcedBalance | undefined {
  for (const id of authority) {
    const found = balances.find((balance) => sourceOf(balance) === id);
    if (found !== undefined) {
      return found;
    }
  }
  const [first] = [...balances].sort((a, b) => byteOrder(sourceOf(a), sourceOf(b)));
  return first;
}

/** The first balance of each source, in the order given. */
function onePerSource(balances: readonly SourcedBalance[]): SourcedBalance[] {
  const seen = new Set<string>();
  return balances.filter((balance) => {
    const id = sourceOf(balance);
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

/** The first balance of each source and amount among those whose amount differs from `chosen`. */
function disagreeing(
  balances: readonly SourcedBalance[],
  chosen: SourcedBalance,
): SourcedBalance[] {
  const seen = new Set<string>();
  return balances.filter((balance) => {
    if (balance.endingBalanceCents === chosen.endingBalanceCents) {
      return false;
    }
    const id = `${sourceOf(balance)}|${String(balance.endingBalanceCents)}`;
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

function cashFact(
  holderKey: string,
  field: string,
  value: number | string,
  balance: FinanceBalance,
  checkedAt: string,
): Fact {
  return FactSchema.parse({
    table: 'officeholders',
    key: holderKey,
    field,
    value,
    evidence: {
      kind: 'dataset',
      value,
      source_url: balance.sourceUrl,
      quote: balanceQuote(balance),
      rule_citation: null,
      checked_at: checkedAt,
    },
    origin: 's07-money',
  });
}

/**
 * Cash facts (`cash_on_hand_cents`, `cash_as_of`, `cash_source_url`) for each officeholder that
 * balances match. A balance matches when its office text resolves to an office, state-level or local
 * (`resolveOffice`), and its filer's name key is that of exactly one current holder of that office;
 * a balance whose office does not resolve, whose name matches no holder, or whose name matches
 * several holders gives no fact and is counted (R2).
 *
 * Two sources (D-944): for one holder the newest period end among every source's balances wins.
 * Balances of that period end with one amount give one evidence per distinct source (two sources
 * make the value High, PIPE-confidence). Different amounts give a conflict row, and only the state
 * authority's amount (`authority`, source ids in order of preference) is written, at Medium.
 * `matchedLocal` counts the matched balances whose office `isLocalOffice` says is local.
 */
export function balanceFacts(input: {
  readonly balances: readonly SourcedBalance[];
  readonly officeholders: readonly OfficeholderRef[];
  /** The office of a balance's text, by the rules of the source that gave it. */
  readonly resolveOffice: (officeText: string, sourceId: string) => string | null;
  readonly checkedAt: string;
  readonly authority?: readonly string[];
  readonly isLocalOffice?: (officeSlug: string) => boolean;
}): {
  readonly facts: readonly Fact[];
  readonly conflicts: readonly ConflictRow[];
  readonly matched: number;
  readonly matchedLocal: number;
  readonly unmatchedOffice: number;
  readonly unmatchedName: number;
  readonly ambiguous: number;
  /** Balances held because their four figures (opening + raised - spent !== ending) did not balance. */
  readonly heldImbalanced: number;
} {
  let matched = 0;
  let matchedLocal = 0;
  let unmatchedOffice = 0;
  let unmatchedName = 0;
  let ambiguous = 0;
  let heldImbalanced = 0;
  // The matched balances of each holder, holders in the order of their first matched balance.
  const byHolder = new Map<string, SourcedBalance[]>();
  for (const balance of input.balances) {
    // Cash on hand requires a valid explicit report date and a non-negative integer balance.
    if (
      !isValidReportDate(balance.reportDate) ||
      !Number.isSafeInteger(balance.endingBalanceCents) ||
      balance.endingBalanceCents < 0
    ) {
      continue;
    }
    if (!checkFinanceBalanceFourFigures(balance).ok) {
      heldImbalanced++;
      continue;
    }
    const officeSlug = input.resolveOffice(balance.officeText, sourceOf(balance));
    if (officeSlug === null) {
      unmatchedOffice++;
      continue;
    }
    const keys = new Set(filerNameKeys(balance.filerName));
    const holders =
      keys.size === 0
        ? []
        : input.officeholders.filter(
            (holder) =>
              holder.current &&
              holder.officeSlug === officeSlug &&
              holderNameKeys(holder).some((candidateKey) => keys.has(candidateKey)),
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
    if (input.isLocalOffice?.(officeSlug) === true) {
      matchedLocal++;
    }
    const list = byHolder.get(holder.sourceKey) ?? [];
    list.push(balance);
    byHolder.set(holder.sourceKey, list);
  }

  const facts: Fact[] = [];
  const disagreements: CashDisagreement[] = [];
  for (const [holderKey, balances] of byHolder) {
    // The newest period end among every source (ISO dates compare as text).
    const newest = balances.reduce(
      (latest, balance) => (balance.reportDate > latest ? balance.reportDate : latest),
      '',
    );
    const current = balances.filter((balance) => balance.reportDate === newest);
    const chosen = chosenBalance(current, input.authority ?? []);
    if (chosen === undefined) {
      continue;
    }
    const others = disagreeing(current, chosen);
    if (others.length > 0) {
      disagreements.push({ holderKey, chosen, others });
    }
    const agreeing = onePerSource([
      chosen,
      ...current.filter(
        (balance) => balance !== chosen && balance.endingBalanceCents === chosen.endingBalanceCents,
      ),
    ]);
    for (const balance of agreeing) {
      facts.push(
        cashFact(
          holderKey,
          'cash_on_hand_cents',
          balance.endingBalanceCents,
          balance,
          input.checkedAt,
        ),
      );
    }
    for (const balance of agreeing) {
      facts.push(cashFact(holderKey, 'cash_as_of', balance.reportDate, balance, input.checkedAt));
    }
    facts.push(cashFact(holderKey, 'cash_source_url', chosen.sourceUrl, chosen, input.checkedAt));
  }
  return {
    facts,
    conflicts: cashConflicts(disagreements, input.checkedAt),
    matched,
    matchedLocal,
    unmatchedOffice,
    unmatchedName,
    ambiguous,
    heldImbalanced,
  };
}
