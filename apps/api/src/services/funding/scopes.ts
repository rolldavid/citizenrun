import type { Db, Tx } from '@citizenrun/db';
import { moneyScopeRow, moneyScopeRows, personScopes, stateNamesOf } from '@citizenrun/db/records';
import type { MoneyScopeRow } from '@citizenrun/db/records';
import { SOURCE_CREDITS } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { stateAgencyName } from '@citizenrun/shared/funding';
import type { MoneyScopeView } from '@citizenrun/shared';
import type { SourceCredit, StateScopeFacts } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';

// The money scopes of a person's Funding (E-FND-01 "scope") and the facts of one scope: its hosts,
// whether its totals are as filed, its state site and its agency. Louisiana's marks and every other
// state's come from these stored facts, never from the scope's code (INV-76).

const FEDERAL = 'federal';

/** One money scope's facts, as the funding reads use them. */
export type ScopeFacts = {
  scope: string;
  isState: boolean;
  officialHosts: readonly string[];
  totalsAsFiled: boolean;
  stateSiteUrl: string | null;
  /** The law that sets the amount above which a donor is named; null when none is stored. */
  itemisationRuleUrl: string | null;
  /** Campaigns are kept by election year, so a period's stored window is its own contributions' days. */
  byElectionYear: boolean;
  agency: string | null;
  periods: ReadonlyArray<{
    cycle: number;
    summaryThrough: string | null;
    spendingThrough: string | null;
  }>;
};

/** A local scope `<ST>-<LOCAL>` is the only kind that holds a hyphen. */
const isLocal = (scope: string): boolean => scope.includes('-');
/** The level of government a money scope is of. */
export function levelOf(scope: string): MoneyScopeView['level'] {
  return scope === FEDERAL ? 'federal' : isLocal(scope) ? 'local' : 'state';
}
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The scopes with a Funding section for the person: 'federal' first when the person has a federal
 * person-cycle, then each state scope with one by code, then each local scope with one by code;
 * each scope only while fundingShown.
 */
export async function personMoneyScopes(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
): Promise<string[]> {
  const stored = await personScopes(tx, personId);
  const others = stored.filter((scope) => scope !== FEDERAL);
  const states = others.filter((scope) => !isLocal(scope)).sort(byCode);
  const locals = others.filter(isLocal).sort(byCode);
  const ordered = stored.includes(FEDERAL)
    ? [FEDERAL, ...states, ...locals]
    : [...states, ...locals];
  return ordered.filter((scope) => fundingShown(ctx, scope));
}

/** query.scope when given; else the first of the person's scopes; else 'federal'. */
export function answeredScope(scopes: readonly string[], requested: string | null): string {
  return requested ?? scopes[0] ?? FEDERAL;
}

function periodsOf(stored: unknown): ScopeFacts['periods'] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return (stored as unknown[]).flatMap((period) => {
    if (typeof period !== 'object' || period === null) {
      return [];
    }
    const p = period as { cycle?: unknown; summary_through?: unknown; spending_through?: unknown };
    const cycle = Number(p.cycle);
    if (!Number.isInteger(cycle)) {
      return [];
    }
    return [
      {
        cycle,
        summaryThrough: typeof p.summary_through === 'string' ? p.summary_through : null,
        spendingThrough: typeof p.spending_through === 'string' ? p.spending_through : null,
      },
    ];
  });
}

/** One scope's facts from its money_scopes row; null when the scope has no row. */
export async function scopeFacts(
  tx: Db | Tx,
  scope: string,
  credits: readonly SourceCredit[] = SOURCE_CREDITS,
): Promise<ScopeFacts | null> {
  const row = await moneyScopeRow(tx, scope);
  return row === null ? null : factsOf(row, credits);
}

/** The facts of a money_scopes row. */
export function factsOf(
  row: MoneyScopeRow,
  credits: readonly SourceCredit[] = SOURCE_CREDITS,
): ScopeFacts {
  const { scope } = row;
  const isState = scope !== FEDERAL;
  const officialHosts = row.officialHosts ?? [];
  return {
    scope,
    isState,
    officialHosts,
    totalsAsFiled: row.totalsAsFiled,
    stateSiteUrl: row.stateSiteUrl,
    itemisationRuleUrl: row.itemisationRuleUrl,
    byElectionYear: row.windowRule === 'latest_campaign',
    // L-money-links: the one publisher whose dataset is on the scope's hosts.
    agency: isState ? stateAgencyName(officialHosts, credits) : null,
    periods: periodsOf(row.periods),
  };
}

/** The state scope facts the row links read; null for the federal scope. */
export function stateScopeOf(facts: ScopeFacts): StateScopeFacts | null {
  return facts.isState ? { officialHosts: facts.officialHosts, agency: facts.agency } : null;
}

/** Logs a state scope whose agency no credit names, once for the request; logs the scope only. */
export function logUnknownAgency(log: Logger, facts: ScopeFacts): void {
  if (facts.isState && facts.agency === null) {
    log.warn('funding.state_agency_unknown', { scope: facts.scope });
  }
}

/** The FEC's host: the federal scope's filing system is named by the credit that covers it. */
export const FEC_HOSTS: readonly string[] = ['www.fec.gov'];

/**
 * `PersonMoney.scopeViews`: each scope in the given order with its level, its stored name (a state's
 * `jurisdictions` name; null for the federal scope and for a local scope, which stores none) and the
 * publisher of its filings as a source credit names it (null when none does).
 */
export async function scopeViewsOf(
  tx: Db | Tx,
  scopes: readonly string[],
  credits: readonly SourceCredit[] = SOURCE_CREDITS,
): Promise<MoneyScopeView[]> {
  const states = [...new Set(scopes.filter((s) => s !== FEDERAL).map((s) => s.slice(0, 2)))];
  const [names, rows] = await Promise.all([stateNamesOf(tx, states), moneyScopeRows(tx, scopes)]);
  return scopes.map((scope) => {
    const level = levelOf(scope);
    if (level === 'federal') {
      return { scope, level, name: null, system: stateAgencyName(FEC_HOSTS, credits) };
    }
    const hosts = rows.get(scope)?.officialHosts ?? [];
    return {
      scope,
      level,
      name: isLocal(scope) ? null : (names.get(scope) ?? null),
      system: hosts.length === 0 ? null : stateAgencyName(hosts, credits),
    };
  });
}
