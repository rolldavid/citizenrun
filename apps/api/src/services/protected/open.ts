import { isPartSaidOpen } from '@citizenrun/db';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

/** Whether somebody can be written to at all: `dms_open` closes the readable messages alone. */
export async function messagesOpen(deps: Deps): Promise<boolean> {
  return (await flagsOf(deps).isOn('dms_open')) || isPartSaidOpen(deps.db, 'protected_chats');
}
