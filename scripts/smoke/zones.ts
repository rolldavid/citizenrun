// Two device zones for a run: one inside quiet hours for the whole run and one outside them
// (04 section 4.5; TEST-quiet-hours).
import { isQuietHour, nextQuietEnd } from '@citizenrun/shared';
import { SmokePreconditionError } from './lib.ts';

export const CANDIDATE_ZONES = [
  'Pacific/Kiritimati',
  'Pacific/Auckland',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/Berlin',
  'Europe/London',
  'Atlantic/Azores',
  'America/Sao_Paulo',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Pacific/Pago_Pago',
] as const;

/** How long both zones must keep their side of quiet hours. */
export const ZONE_MARGIN_MINUTES = 90;

const MS_PER_MINUTE = 60_000;

/**
 * `quiet`: the first candidate quiet at `now` and 90 minutes later; `day`: the first not quiet at
 * either; `quietEnd`: the next 08:00 in `quiet`. Throws when either zone is missing.
 */
export function pickZones(now: Date): { quiet: string; day: string; quietEnd: Date } {
  const later = new Date(now.getTime() + ZONE_MARGIN_MINUTES * MS_PER_MINUTE);
  const quiet = CANDIDATE_ZONES.find((zone) => isQuietHour(now, zone) && isQuietHour(later, zone));
  const day = CANDIDATE_ZONES.find((zone) => !isQuietHour(now, zone) && !isQuietHour(later, zone));
  if (quiet === undefined || day === undefined) {
    throw new SmokePreconditionError('no quiet zone and day zone for this instant');
  }
  return { quiet, day, quietEnd: nextQuietEnd(now, quiet) };
}
