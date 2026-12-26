// Which money scope an office's money is read in: one rule for the office page, its race, its
// Funding pointers, the card line and the ease score.

const FEDERAL = 'federal';

type ScopeOffice = {
  level: string;
  /** The two-letter code of the office's state. */
  state: string;
};

/** A period somebody filed for an office in a local scope. */
export type LocalPeriod = { scope: string; cycle: number };

/** The loaded local scopes `<ST>-<LOCAL>` of a state, in text order. */
export function localScopesIn(state: string, loaded: Iterable<string>): string[] {
  return [...loaded].filter((scope) => scope.startsWith(`${state}-`)).sort();
}

/** The scope of an office's win benchmark: `federal` for a federal office, else its state's; none is local. */
export function officeBenchmarkScope(office: ScopeOffice): string {
  return office.level === FEDERAL ? FEDERAL : office.state;
}

/**
 * The scope an office's money is read in: `federal` for a federal office; else the local scope the
 * newest period of this office was filed in, the first by code where two are as new; else its state's.
 */
export function officeMoneyScope(office: ScopeOffice, filed: readonly LocalPeriod[]): string {
  if (office.level === FEDERAL) {
    return FEDERAL;
  }
  const [newest] = [...filed].sort(
    (a, b) => b.cycle - a.cycle || (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0),
  );
  return newest?.scope ?? office.state;
}
