import type { Db, Tx } from '@citizenrun/db';
import { officeLocalPeriods } from '@citizenrun/db/records';
import { localScopesIn, officeMoneyScope } from '@citizenrun/shared';
import type { RecordContext } from '@citizenrun/shared/record';

type ScopedOffice = { id: string; level: string; state: string };

/**
 * The money scope of each office, by office id. One statement for them all, and none where funding is
 * off or no local scope of their states is loaded.
 */
export async function officeMoneyScopes(
  tx: Db | Tx,
  ctx: RecordContext,
  offices: readonly ScopedOffice[],
): Promise<Map<string, string>> {
  const loaded = [...ctx.moneyScopes.keys()];
  const local = ctx.switches.fundingOn
    ? offices.filter(
        (office) => office.level !== 'federal' && localScopesIn(office.state, loaded).length > 0,
      )
    : [];
  const filed = await officeLocalPeriods(tx, {
    officeIds: local.map((office) => office.id),
    scopes: [...new Set(local.flatMap((office) => localScopesIn(office.state, loaded)))],
  });
  return new Map(
    offices.map((office) => [office.id, officeMoneyScope(office, filed.get(office.id) ?? [])]),
  );
}

/** The money scope of one office (officeMoneyScopes). */
export async function officeMoneyScopeOf(
  tx: Db | Tx,
  ctx: RecordContext,
  office: ScopedOffice,
): Promise<string> {
  return (await officeMoneyScopes(tx, ctx, [office])).get(office.id) ?? office.state;
}
