import { blockUser as requestBlock, unblockUser as requestUnblock } from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/** Blocks a user (E-USR-07). */
export async function blockUser(userId: string): Promise<Outcome<void>> {
  const outcome = await attempt(() => requestBlock(userId));
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}

/** Unblocks a user (E-USR-08). */
export async function unblockUser(userId: string): Promise<Outcome<void>> {
  const outcome = await attempt(() => requestUnblock(userId));
  return outcome.ok ? { ok: true, value: undefined } : outcome;
}
