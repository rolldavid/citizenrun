import type { UnfollowPersonResponse } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { personRowOf } from './person-row.ts';

// E-PPL-04: ends the viewer's follow of the person and, when it is claimed, of its owner, so
// `viewer.following` (which counts either) becomes false (PB-37). Missing rows succeed.

/** E-PPL-04: 404 when L-person-resolve refuses the id; otherwise `{ following: false }`. */
export function unfollowPerson(
  deps: Deps,
  input: { userId: string; personId: string },
): Promise<UnfollowPersonResponse> {
  return deps.db.transaction(async (tx) => {
    const person = await personRowOf(tx, input.personId);
    // index: follows_pkey
    await tx.execute(
      sql`delete from follows
          where follower_id = ${input.userId}::uuid
            and ((target_type = 'person' and target_id = ${person.id}::uuid)
              or (target_type = 'user' and target_id = ${person.claimedBy}::uuid))`,
    );
    return { following: false };
  });
}
