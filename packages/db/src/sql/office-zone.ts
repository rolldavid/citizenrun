import { STATE_TIME_ZONES } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

const STATE_ZONES = JSON.stringify(STATE_TIME_ZONES);

/** The zone of a state's code, as SQL; null for the nation, which has none of its own. */
export function stateZoneSql(state: SQL): SQL {
  return sql`(${STATE_ZONES}::text::jsonb ->> (${state})::text)`;
}

/**
 * The zone an office's filing dates are in, from its `jurisdictions` alias: its own, else the one
 * most of its state keeps. Null for the nation, whose dates take the fallback zone (L-days-until).
 */
export function officeZoneSql(alias: string): SQL {
  const j = sql.identifier(alias);
  return sql`coalesce(${j}.timezone, ${stateZoneSql(sql`${j}.state`)})`;
}
