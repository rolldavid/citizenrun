// L-record-visibility: what may show, from the kill switches and the loaded money scopes.

/** The switches and scopes a request reads once (the record context). */
export type RecordContext = {
  switches: { fundingOn: boolean };
  /** Keyed by money scope: `federal` and, later, state codes. */
  moneyScopes: ReadonlyMap<string, { loadedCycles: readonly number[]; topicLinesLive: boolean }>;
};

/** True when `funding_on` is on and the money scope has at least one loaded cycle. */
export function fundingShown(ctx: RecordContext, moneyScope: string): boolean {
  if (!ctx.switches.fundingOn) {
    return false;
  }
  const scope = ctx.moneyScopes.get(moneyScope);
  return scope !== undefined && scope.loadedCycles.length > 0;
}
