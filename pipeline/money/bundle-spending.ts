// The money bundle's spending files (D-942 O-O): the federal build's lines and payees with each
// carried state's after them, and money_gate_18 run on the bundle before it is published, as the
// loader runs it. A failure names a line's or payee's source key, never an amount.
import { looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { spendingAgreement } from '@citizenrun/shared/funding';
import { BMoneySpendingLineSchema, BMoneySpendingPayeeSchema } from '@citizenrun/shared/kinds';
import { FEC_HOSTS, hostAllowed } from '@citizenrun/shared/record';
import type { HostPattern } from '@citizenrun/shared/record';
import type { MoneyRows } from './bundle-rows.ts';
import type { GateResult } from './gates.ts';

export type SpendingFiles = {
  readonly lines: unknown[];
  readonly payees: unknown[];
};

/**
 * The bundle's spending files, or null when neither the federal output nor any carried state
 * output has one and the last bundle listed none, so a bundle before them lists no such file.
 */
export function spendingFiles(
  federal: {
    lines: readonly Record<string, unknown>[] | null;
    payees: readonly Record<string, unknown>[] | null;
  },
  states: readonly {
    spendingLines: readonly Record<string, unknown>[];
    spendingPayees: readonly Record<string, unknown>[];
  }[],
  listedBefore: boolean,
): SpendingFiles | null {
  const stateLines = states.flatMap((state) => state.spendingLines);
  const statePayees = states.flatMap((state) => state.spendingPayees);
  if (federal.lines === null && stateLines.length === 0 && !listedBefore) {
    return null;
  }
  const byKey = (a: unknown, b: unknown): number => {
    const x = String((a as { source_key?: unknown }).source_key);
    const y = String((b as { source_key?: unknown }).source_key);
    return x < y ? -1 : x > y ? 1 : 0;
  };
  return {
    lines: [...(federal.lines ?? []), ...stateLines].sort(byKey),
    payees: [...(federal.payees ?? []), ...statePayees].sort(byKey),
  };
}

const FAILURES_KEPT = 20;
const DETAIL_MAX = 2000;

function sourceKeyOf(row: unknown): string {
  const key = (row as { source_key?: unknown } | null)?.source_key;
  return typeof key === 'string' ? key : '(no source key)';
}

/** The filer period a line resolves through: `<scope>|<cycle>|<filer id>`. */
const filerPeriod = (scope: string, cycle: number, filer: string): string =>
  `${scope}|${String(cycle)}|${filer}`;

/**
 * The filer periods a spending line may resolve through: a federal `P` or `A` campaign committee
 * link, or a state filer link, each of a person.
 */
function ownFilerPeriods(links: MoneyRows['finance_filer_links']): Set<string> {
  const own = new Set<string>();
  for (const link of links) {
    if (link.person_key === '') continue;
    if (
      link.scope === 'federal' &&
      link.filer_kind === 'fec_committee' &&
      link.fec_committee_id !== null &&
      link.link_kind === 'campaign' &&
      (link.fec_designation === 'P' || link.fec_designation === 'A')
    ) {
      own.add(filerPeriod('federal', link.cycle, link.fec_committee_id));
    } else if (
      link.scope !== 'federal' &&
      link.filer_kind === 'state_filer' &&
      link.state_filer_id !== null
    ) {
      own.add(filerPeriod(link.scope, link.cycle, link.state_filer_id));
    }
  }
  return own;
}

function lineFilerPeriod(row: unknown): string | null {
  const line = row as {
    scope?: unknown;
    cycle?: unknown;
    fec_committee_id?: unknown;
    state_filer_id?: unknown;
  } | null;
  if (line === null || typeof line.scope !== 'string' || typeof line.cycle !== 'number') {
    return null;
  }
  const filer =
    typeof line.fec_committee_id === 'string'
      ? line.fec_committee_id
      : typeof line.state_filer_id === 'string'
        ? line.state_filer_id
        : '';
  return filerPeriod(line.scope, line.cycle, filer);
}

/**
 * The spending files without the lines of a filer period whose only own link a `finance_link`
 * withdraw left out, and without those lines' payees: as the filer's receipts are left out.
 * `before` is the build's links, `after` the links the overrides left.
 */
export function withoutWithdrawnFilers(
  files: SpendingFiles,
  before: MoneyRows['finance_filer_links'],
  after: MoneyRows['finance_filer_links'],
): SpendingFiles {
  const kept = ownFilerPeriods(after);
  const withdrawn = new Set([...ownFilerPeriods(before)].filter((period) => !kept.has(period)));
  if (withdrawn.size === 0) {
    return files;
  }
  const dropped = new Set<string>();
  const lines = files.lines.filter((row) => {
    const period = lineFilerPeriod(row);
    if (period !== null && withdrawn.has(period)) {
      dropped.add(sourceKeyOf(row));
      return false;
    }
    return true;
  });
  const payees = files.payees.filter((row) => {
    const line = (row as { line_source_key?: unknown } | null)?.line_source_key;
    return typeof line !== 'string' || !dropped.has(line);
  });
  return { lines, payees };
}

/**
 * money_gate_18 `own_spending` on the bundle (D-942 O-O): every spending line parses and resolves a
 * finance link of its scope, cycle and filer (a `P` or `A` campaign committee link for a federal
 * line, the state filer link for a state line) to a person; its `filer_itemised_cents` is the sum
 * of its filer's lines in the cycle; its `totals_agreement` is the spending rule's for its figures;
 * its `source_url` is on the scope's money hosts. Every payee parses (an organisation's name with no
 * personal data and no person's `LAST, FIRST` shape), names a line of the bundle, and a line's
 * payees sum to no more than its amount.
 */
export function gate18(files: SpendingFiles, rows: MoneyRows): GateResult {
  const failing: string[] = [];
  const own = ownFilerPeriods(rows.finance_filer_links);
  const scopeHosts = new Map<string, readonly HostPattern[]>();
  for (const scope of rows.money_scopes) {
    scopeHosts.set(scope.scope, scope.official_hosts ?? []);
  }
  const hostsOf = (scope: string): readonly HostPattern[] =>
    scope === 'federal'
      ? FEC_HOSTS
      : (scopeHosts.get(scope) ?? scopeHosts.get(scope.slice(0, 2)) ?? []);

  const sums = new Map<string, number>();
  const stated: { key: string; filer: string; cents: number }[] = [];
  const amounts = new Map<string, number>();
  for (const row of files.lines) {
    const parsed = BMoneySpendingLineSchema.safeParse(row);
    if (!parsed.success) {
      failing.push(`${sourceKeyOf(row)} (does not parse)`);
      continue;
    }
    const line = parsed.data;
    const filer = filerPeriod(
      line.scope,
      line.cycle,
      line.fec_committee_id ?? line.state_filer_id ?? '',
    );
    if (!own.has(filer)) {
      failing.push(`${line.source_key} (no own campaign link of its filer and cycle)`);
    }
    if (
      line.totals_agreement !==
      spendingAgreement(line.filer_itemised_cents, line.second_source_cents)
    ) {
      failing.push(`${line.source_key} (totals_agreement is not the spending rule's)`);
    }
    if (!hostAllowed(line.source_url, hostsOf(line.scope))) {
      failing.push(`${line.source_key} (source_url is off the money hosts)`);
    }
    sums.set(filer, (sums.get(filer) ?? 0) + line.amount_cents);
    stated.push({ key: line.source_key, filer, cents: line.filer_itemised_cents });
    amounts.set(line.source_key, line.amount_cents);
  }
  for (const each of stated) {
    if (each.cents !== sums.get(each.filer)) {
      failing.push(`${each.key} (filer_itemised_cents is not the sum of its filer's lines)`);
    }
  }
  const payeeSums = new Map<string, number>();
  for (const row of files.payees) {
    // A payee name holding personal data or shaped like a person's (D-1060 item 2) is named as
    // such, whether or not the rest of its row parses.
    const name = (row as { payee_name?: unknown } | null)?.payee_name;
    if (typeof name === 'string' && (looksPersonal(name) || looksLikePersonName(name))) {
      failing.push(`${sourceKeyOf(row)} (personal data)`);
    }
    const parsed = BMoneySpendingPayeeSchema.safeParse(row);
    if (!parsed.success) {
      failing.push(`${sourceKeyOf(row)} (does not parse)`);
      continue;
    }
    const payee = parsed.data;
    if (!amounts.has(payee.line_source_key)) {
      failing.push(`${payee.source_key} (a payee of no line)`);
      continue;
    }
    payeeSums.set(
      payee.line_source_key,
      (payeeSums.get(payee.line_source_key) ?? 0) + payee.amount_cents,
    );
  }
  for (const [key, sum] of payeeSums) {
    if (sum > (amounts.get(key) ?? 0)) {
      failing.push(`${key} (its payees sum above its amount)`);
    }
  }
  const checked = files.lines.length + files.payees.length;
  if (failing.length === 0) {
    return { name: 'money_gate_18', passed: true, detail: `checked ${String(checked)} rows` };
  }
  const unique = [...new Set(failing)].sort();
  const detail = `${String(unique.length)} failing of ${String(checked)}: ${unique
    .slice(0, FAILURES_KEPT)
    .join(', ')}`;
  return {
    name: 'money_gate_18',
    passed: false,
    detail: detail.length <= DETAIL_MAX ? detail : `${detail.slice(0, DETAIL_MAX - 3)}...`,
  };
}
