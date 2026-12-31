import { givePart, openStore, readStoresAside } from '@citizenrun/messaging/server/protected';
import type { GivenPart, PartKeys } from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import type { ProtectedStorePartBody } from './wire.ts';

// The server's part of the key with which a browser keeps private chats. It opens nothing by itself, it is
// stored nowhere, and it is in no log. Where no key of the server is set nobody gets a part, and a browser
// that needs one stays closed: it deletes nothing for that.

const partKeysOf = ({ env: { chatStoreKeys } }: Deps): PartKeys | null =>
  chatStoreKeys === null
    ? null
    : {
        newest: chatStoreKeys.length,
        keyOf: (version) => chatStoreKeys[version - 1] ?? null,
      };

/**
 * The part for a store of this account. The session is held meanwhile, so a store that asks while somebody
 * signs out everywhere is either set aside with the others or refused.
 */
export async function partOfStore(
  deps: Deps,
  { userId, sessionId }: Viewer,
  { store, version, isFirst }: ProtectedStorePartBody,
): Promise<GivenPart> {
  const keys = partKeysOf(deps);
  if (keys === null) {
    return { state: 'none' };
  }
  const now = deps.clock.now();
  return deps.db.transaction(async (tx) => {
    // index: sessions_pkey
    const live = await tx.execute<{ one: number }>(
      sql`select 1 as one from sessions
          where id = ${sessionId}::uuid and user_id = ${userId}::uuid for key share`,
      'objects',
    );
    if (live.length === 0) {
      throw new ApiError('unauthenticated');
    }
    return givePart(tx, keys, { accountId: userId, sessionId, store, version, isFirst, now });
  });
}

/** The browsers of this person that wait for a yes, for a device on the list. */
export const storesAside = (
  deps: Deps,
  { userId, sessionId }: Viewer,
): ReturnType<typeof readStoresAside> =>
  deps.db.transaction((tx) =>
    readStoresAside(tx, { accountId: userId, sessionId, now: deps.clock.now() }),
  );

/** A device of the list says that one of them is theirs. */
export async function giveStoreBack(
  deps: Deps,
  { userId, sessionId }: Viewer,
  store: string,
): Promise<void> {
  const now = deps.clock.now();
  const done = await deps.db.transaction((tx) =>
    openStore(tx, { accountId: userId, sessionId, store, now }),
  );
  if (!done.ok) {
    throw new ApiError(done.code);
  }
}
