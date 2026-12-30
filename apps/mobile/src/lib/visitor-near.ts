// D-1185: offices around a visitor who shares where they are. The position is rounded on the device,
// goes into one request body and is dropped; what stays, in memory, is the ZIP code nearest to it,
// as if the visitor had typed it.
import { NEAR_POSITION_DECIMALS, regionOf, roundHalfAwayFromZero } from '@citizenrun/shared';
import { findNearestZip } from '@citizenrun/shared/api';

import { location } from '@/platform/location';
import type { PermissionState, PositionOutcome } from '@/platform/location';

import { setVisitorZip, visitorZip } from './visitor-zip';

/** What came of asking where a visitor is. `replaced`: they gave a ZIP code themselves meanwhile. */
export type VisitorNearOutcome =
  | { kind: 'found' | 'nowhere' | 'failed' | 'replaced' }
  | { kind: 'permission'; state: PermissionState }
  | Exclude<PositionOutcome, { kind: 'position' }>;

let asked = false;

function rounded(value: number): number {
  return roundHalfAwayFromZero(value, NEAR_POSITION_DECIMALS);
}

async function find(asksAgain: boolean, onLocating: () => void): Promise<VisitorNearOutcome> {
  const before = visitorZip();
  let state = await location.getPermission();
  if (state === 'undetermined' || (asksAgain && state === 'denied')) {
    state = await location.requestPermission();
  }
  if (state !== 'granted' && state !== 'limited') {
    return { kind: 'permission', state };
  }
  onLocating();
  const position = await location.getCurrentPosition();
  if (position.kind !== 'position') {
    return position;
  }
  // Outside the country nothing is sent.
  if (regionOf([position.lng, position.lat]) === null) {
    return { kind: 'nowhere' };
  }
  if (visitorZip() !== before) {
    return { kind: 'replaced' };
  }
  const { zip } = await findNearestZip({ lat: rounded(position.lat), lng: rounded(position.lng) });
  if (visitorZip() !== before) {
    return { kind: 'replaced' };
  }
  return zip !== null && setVisitorZip(zip) ? { kind: 'found' } : { kind: 'nowhere' };
}

/** A press on "Near me": asks, again too after a refusal the device still lets one change. */
export async function findVisitorNear(onLocating: () => void): Promise<VisitorNearOutcome> {
  asked = true;
  try {
    return await find(true, onLocating);
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * A visitor's press on Explore: asks once in a visit, and never after a refusal. Whatever comes of
 * it but a place changes nothing and says nothing.
 */
export function askWhereVisitorIs(): void {
  if (asked || visitorZip() !== null) {
    return;
  }
  asked = true;
  find(false, () => undefined).catch(() => undefined);
}

/** Test seam: a new visit. Production code never calls it. */
export function resetVisitorNear(): void {
  asked = false;
}
