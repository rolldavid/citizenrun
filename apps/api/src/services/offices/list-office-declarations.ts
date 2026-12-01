import { ApiError } from '@citizenrun/shared';
import type { ListOfficeDeclarationsQuery, Page, PublicDeclarationView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { listDeclaredRunners } from './declared-runners.ts';

// E-OFF-10: an office's public declared runners, paged. A retired office still answers.

/** E-OFF-10: one page of the office's declared runners; 404 `not_found` when no office has the id. */
export async function listOfficeDeclarations(
  deps: Deps,
  viewerId: string | null,
  officeId: string,
  query: ListOfficeDeclarationsQuery,
  now: Date,
): Promise<Page<PublicDeclarationView>> {
  // index: offices_pkey
  const rows = await deps.db.execute<{ id: string }>(
    sql`select id from offices where id = ${officeId}::uuid`,
    'objects',
  );
  if (rows.length === 0) {
    throw new ApiError('not_found');
  }
  return listDeclaredRunners(deps.db, {
    officeId,
    viewerId,
    cursor: query.cursor ?? null,
    limit: query.limit,
    media: deps.storage.media,
    now,
  });
}
