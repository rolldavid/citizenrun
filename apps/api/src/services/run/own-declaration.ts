import { declarations } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';

/** A row of `declarations` as Drizzle selects it, with camelCase keys. */
export type DeclarationRow = typeof declarations.$inferSelect;

/**
 * The viewer's declaration by id, ended ones included; ApiError('not_found') when it is missing
 * or another user's, so the two answers cannot be told apart.
 */
export async function loadOwnDeclaration(
  db: Db | Tx,
  viewerId: string,
  declarationId: string,
  options?: { forUpdate?: boolean },
): Promise<DeclarationRow> {
  // index: declarations_pkey
  const query = db
    .select()
    .from(declarations)
    .where(and(eq(declarations.id, declarationId), eq(declarations.userId, viewerId)));
  const [row] = options?.forUpdate === true ? await query.for('update') : await query;
  if (row === undefined) {
    throw new ApiError('not_found');
  }
  return row;
}
