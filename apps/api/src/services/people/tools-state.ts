import type { Db, Tx } from '@citizenrun/db';
import { toolsStateOf } from './resolve-person.ts';

// L-person-resolve rule 4 (PB-13): the state whose candidate-tools flag applies to a person.

/**
 * The tools state of a person: the state of the office of the race they stand in on `now`, else of
 * their newest race, else of the first current seat by `since`, else null (every tool off). One
 * statement, the one L-person-resolve runs.
 */
export function personToolsState(tx: Db | Tx, personId: string, now: Date): Promise<string | null> {
  return toolsStateOf(tx, personId, now);
}
