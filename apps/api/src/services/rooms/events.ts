import type { Tx } from '@citizenrun/db';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// What a room tells the notifications, by ids only and in the transaction of the change. Whoever
// writes a notice looks at membership, block and message again. A discussion never tells its members.

export async function tellInvited(deps: Deps, tx: Tx, invitationId: string): Promise<void> {
  await enqueueOf(deps)('notify.event', { event: 'group_invited', invitationId }, { tx });
}
