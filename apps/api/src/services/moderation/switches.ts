import { ApiError } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// The kill switches a request checks before it writes. They are read only through the server flag
// helper and its 30-second cache, never by a query of app_flags here. A missing row is a defect:
// AppFlagMissingError propagates as a 500.

export type GatedSwitch =
  | 'signups_open'
  | 'posting_open'
  | 'uploads_open'
  | 'web_video_open'
  | 'shares_open'
  | 'room_files_open';

/** Throws ApiError(code) when the app_flags row is off; reads only through the server flag helper (30-second cache). */
export async function requireSwitch(
  deps: Deps,
  key: GatedSwitch,
  code: 'signups_closed' | 'posting_paused' | 'uploads_paused' | 'web_video_paused',
): Promise<void> {
  if (!(await flagsOf(deps).isOn(key))) {
    throw new ApiError(code);
  }
}
