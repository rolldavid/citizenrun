import { issues } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { FieldCode } from '@citizenrun/shared';
import { inArray } from 'drizzle-orm';

/** Answers `unknown_issue` with the index in `field` of every id that is not an issue. */
export async function refuseUnknownIssues(
  db: Db,
  ids: readonly string[],
  field: 'issues' | 'changes',
): Promise<void> {
  // index: issues_pkey
  const known = await db
    .select({ id: issues.id })
    .from(issues)
    .where(inArray(issues.id, [...ids]));
  const knownIds = new Set(known.map((row) => row.id));
  const fields: Record<string, FieldCode> = {};
  ids.forEach((id, index) => {
    if (!knownIds.has(id)) {
      fields[`${field}.${String(index)}.issueId`] = 'invalid_value';
    }
  });
  if (Object.keys(fields).length > 0) {
    throw new ApiError('unknown_issue', { fields });
  }
}
