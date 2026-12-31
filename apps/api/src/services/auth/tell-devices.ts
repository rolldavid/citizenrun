import type { Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

/** Tells the account's devices that a way in was added or removed. */
export async function tellDevices(
  deps: Deps,
  tx: Tx,
  input: { userId: string; added: boolean },
): Promise<void> {
  const { userId, added } = input;
  await enqueueOf(deps)(
    'notify.event',
    {
      event: 'account_notice',
      userId,
      kind: added ? 'way_in_added' : 'way_in_removed',
      subjectType: 'user',
      // The id of the change: each one is told, also the second of a day.
      subjectId: newId(),
    },
    { tx },
  );
}
