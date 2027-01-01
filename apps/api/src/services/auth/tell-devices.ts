import type { Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import type { AccountNoticeKind } from '@citizenrun/shared';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

type WayInChange = Extract<
  AccountNoticeKind,
  'way_in_added' | 'way_in_requested' | 'way_in_removed'
>;

/** Tells the account's devices what became of its ways in. */
export async function tellDevices(
  deps: Deps,
  tx: Tx,
  input: { userId: string; change: WayInChange },
): Promise<void> {
  const { userId, change } = input;
  await enqueueOf(deps)(
    'notify.event',
    {
      event: 'account_notice',
      userId,
      kind: change,
      subjectType: 'user',
      // The id of the change: each one is told, also the second of a day.
      subjectId: newId(),
    },
    { tx },
  );
}
