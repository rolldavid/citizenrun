import type { LandingOpen } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { isDatabaseBusy } from '../../lib/sql-state.ts';
import { messagesOpen } from '../protected/open.ts';

const CLOSED: LandingOpen = { dms: false, rooms: false, activity: false };
const lastKnown = new WeakMap<Deps, LandingOpen>();

/**
 * What the landing may speak of today (D-1187), from the switches the features themselves read. While
 * the database is too busy to say so it is what was last known, and before that nothing.
 */
export async function landingOpen(deps: Deps): Promise<LandingOpen> {
  const flags = flagsOf(deps);
  try {
    const [dms, rooms, activity] = await Promise.all([
      messagesOpen(deps),
      flags.isOn('room_joins_open'),
      flags.isOn('activity_reader_on'),
    ]);
    const open = { dms, rooms, activity };
    lastKnown.set(deps, open);
    return open;
  } catch (error) {
    if (!isDatabaseBusy(error)) {
      throw error;
    }
    return lastKnown.get(deps) ?? CLOSED;
  }
}
