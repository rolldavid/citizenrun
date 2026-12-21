import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, LocationResult } from '@citizenrun/shared';

import type { DeviceLocation, PermissionState } from '@/platform/location/types';

export type FeedLocationDeps = {
  location: DeviceLocation;
  setLocation: (body: {
    lat: number;
    lng: number;
    precision: 'exact' | 'approx';
  }) => Promise<LocationResult>;
};
export type FeedLocationOutcome =
  | { kind: 'saved'; precision: 'exact' | 'approx'; result: LocationResult } // 200 matched
  | { kind: 'notCovered'; territory: 'PR' | 'GU' | 'VI' | 'AS' | 'MP'; result: LocationResult }
  | { kind: 'failure'; failure: 'denied' | 'blocked' | 'services_off' | 'failed' }
  | { kind: 'refused'; code: ErrorCode } // an ApiError from E-ME-13
  | { kind: 'unsupported' }; // no device location here

function isGrant(permission: PermissionState): boolean {
  return permission === 'granted' || permission === 'limited';
}

/** The outcome of a permission request that did not grant; null for a grant. */
function refusedRequest(permission: PermissionState): FeedLocationOutcome | null {
  switch (permission) {
    case 'granted':
    case 'limited':
      return null;
    case 'blocked':
      return { kind: 'failure', failure: 'blocked' };
    case 'denied':
      return { kind: 'failure', failure: 'denied' };
    case 'undetermined':
      // The web's prompt ended with no decision and no position.
      return { kind: 'failure', failure: 'failed' };
    case 'unsupported':
    default:
      return { kind: 'unsupported' };
  }
}

/** E-ME-13 with the position's own values; the coordinates stay in this call's arguments. */
async function sendPosition(
  deps: FeedLocationDeps,
  body: { lat: number; lng: number; precision: 'exact' | 'approx' },
): Promise<FeedLocationOutcome> {
  let result: LocationResult;
  try {
    result = await deps.setLocation(body);
  } catch (caught) {
    if (caught instanceof ApiError) return { kind: 'refused', code: caught.code };
    return { kind: 'failure', failure: 'failed' };
  }
  if (result.outcome === 'matched') {
    return { kind: 'saved', precision: body.precision, result };
  }
  if (result.territory === null) return { kind: 'refused', code: 'internal' };
  return { kind: 'notCovered', territory: result.territory, result };
}

/** PM-location's permission order, then E-ME-13. Never throws; never stores or logs a coordinate. */
export async function runFeedLocationFlow(
  deps: FeedLocationDeps,
  onStatus: (s: 'asking' | 'locating') => void,
): Promise<FeedLocationOutcome> {
  const { location } = deps;
  try {
    if (!location.supported) return { kind: 'unsupported' };

    // Never prompts; a blocked permission is never asked again (06c 1.4).
    const current = await location.getPermission();
    if (current === 'blocked') return { kind: 'failure', failure: 'blocked' };
    if (current === 'unsupported') return { kind: 'unsupported' };
    if (!isGrant(current)) {
      onStatus('asking');
      const refused = refusedRequest(await location.requestPermission());
      if (refused !== null) return refused;
    }

    onStatus('locating');
    const position = await location.getCurrentPosition();
    switch (position.kind) {
      case 'position':
        return await sendPosition(deps, {
          lat: position.lat,
          lng: position.lng,
          precision: position.precision,
        });
      case 'denied':
        return { kind: 'failure', failure: position.state };
      case 'unavailable':
        switch (position.code) {
          case 'location.services_off':
            return { kind: 'failure', failure: 'services_off' };
          case 'location.insecure_context':
          case 'location.unsupported':
            return { kind: 'unsupported' };
          case 'location.timeout':
          case 'location.unavailable':
          default:
            return { kind: 'failure', failure: 'failed' };
        }
      default:
        return { kind: 'failure', failure: 'failed' };
    }
  } catch {
    // A module that threw gave no answer this flow can use.
    return { kind: 'failure', failure: 'failed' };
  }
}
