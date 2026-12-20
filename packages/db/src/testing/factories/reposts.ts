import { newId } from '@citizenrun/shared';
import type { Db } from '../../client.ts';
import type { NewPostRow, PostRow } from '../../schema/social.ts';
import { insertUser } from './accounts.ts';
import { insertOffice } from './civic.ts';
import { defaultFactoryContext } from './context.ts';
import type { FactoryContext } from './context.ts';
import { insertPost, makePost } from './social.ts';

/** The overrides of the OfficeShare factory. */
export type OfficeShareOverrides = {
  officeId?: string;
  authorId?: string;
  caption?: string | null;
  status?: 'live' | 'held' | 'removed';
  createdAt?: Date;
};

function shareColumns(overrides: OfficeShareOverrides): Partial<NewPostRow> {
  return {
    sharedOfficeId: overrides.officeId ?? newId(),
    caption: overrides.caption ?? null,
    status: overrides.status ?? 'live',
    ...(overrides.authorId === undefined ? {} : { authorId: overrides.authorId }),
    ...(overrides.createdAt === undefined ? {} : { createdAt: overrides.createdAt }),
  };
}

/**
 * An office share: kind `repost`, `repost_of` null, `shared_office_id` the office, no caption,
 * live. Without an `officeId` or an `authorId` the row names new ids; insertOfficeShare creates them.
 */
export function makeOfficeShare(
  overrides: OfficeShareOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPostRow {
  return makePost(shareColumns(overrides), ctx);
}

/** Writes makeOfficeShare, creating the office and the author when not given; moves no counter. */
export async function insertOfficeShare(
  db: Db,
  overrides: OfficeShareOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PostRow> {
  const officeId = overrides.officeId ?? (await insertOffice(db)).id;
  const authorId = overrides.authorId ?? (await insertUser(db, {}, ctx)).id;
  return insertPost(db, shareColumns({ ...overrides, officeId, authorId }), ctx);
}
