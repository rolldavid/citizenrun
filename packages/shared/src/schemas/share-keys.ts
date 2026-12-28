/** The key of a period's money, for a share of `money`. */
export function moneyShareKey(period: { personId: string; scope: string; cycle: number }): string {
  return `${period.personId}|${period.scope}|${String(period.cycle)}`;
}

const MONEY_KEY =
  /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\|(federal|[A-Z]{2}(?:-[A-Z0-9]{2,8})?)\|(\d{4})$/;

/** The parts of a `money` key; null for anything moneyShareKey does not make. */
export function parseMoneyShareKey(
  key: string,
): { personId: string; scope: string; cycle: number } | null {
  const [, personId, scope, cycle] = MONEY_KEY.exec(key) ?? [];
  return personId === undefined || scope === undefined || cycle === undefined
    ? null
    : { personId, scope, cycle: Number(cycle) };
}
