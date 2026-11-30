import { ApiError } from '@citizenrun/shared';
import type { KeyRing } from '@citizenrun/shared/crypto';
import type { Db } from '@citizenrun/db';
import { recordClick } from './search-log.ts';
import { readSearchId } from './search-token.ts';

/** E-EXP-05: records the office tapped from a search; ApiError not_found or not_in_results. */
export async function recordSearchClick(
  deps: { db: Db; keyRing: KeyRing },
  input: { searchId: string; officeId: string; now: Date },
): Promise<void> {
  const id = readSearchId(deps.keyRing, input.searchId, input.now);
  if (id === null) {
    throw new ApiError('not_found');
  }
  const outcome = await recordClick(deps.db, id, input.officeId);
  if (outcome === 'missing') {
    throw new ApiError('not_found');
  }
  if (outcome === 'not_in_results') {
    throw new ApiError('not_in_results');
  }
  // 'recorded' and 'already_clicked' answer 204; nothing about the viewer is written.
}
