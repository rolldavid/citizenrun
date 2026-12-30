import { ApiError } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

/** 409 chat_protected once private messages are encrypted ones: no readable one is taken from then on. */
export async function refuseReadable(deps: Deps): Promise<void> {
  if (await flagsOf(deps).isOn('protected_chats')) {
    throw new ApiError('chat_protected');
  }
}
