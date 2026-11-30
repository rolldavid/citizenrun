// MAP-privacy: what a press on "Near me" does with the answer of the location module. Pure; the
// position is a value of this call only and is never stored, logged or sent.
import { regionOf } from '@citizenrun/shared';
import type { LngLat, LngLatBounds, MapArea } from '@citizenrun/shared';

import type { PermissionState, PositionOutcome } from '@/platform/location';

export type NearMeFailure =
  'denied' | 'blocked' | 'services_off' | 'failed' | 'outside_us' | 'not_covered';

export type NearMeInput =
  | { kind: 'permission'; state: PermissionState } // the sequence stopped before a position was asked
  | PositionOutcome;

export type NearMeDecision =
  | { kind: 'fly'; point: LngLat }
  | { kind: 'fail'; failure: NearMeFailure; fallback: LngLatBounds | null };

function permissionFailure(state: PermissionState): NearMeFailure | null {
  switch (state) {
    case 'granted':
    case 'limited':
      return null;
    case 'blocked':
      return 'blocked';
    case 'denied':
    case 'undetermined':
      return 'denied';
    case 'unsupported':
      return 'failed';
  }
}

/** Fly to the device's point, or fail; with no position the camera falls back to the home area. */
export function nearMeDecision(
  input: NearMeInput,
  coveredAreas: readonly MapArea[],
  home: LngLatBounds | null,
): NearMeDecision {
  switch (input.kind) {
    case 'permission': {
      // A grant that stopped the sequence gave no position.
      const failure = permissionFailure(input.state) ?? 'failed';
      return { kind: 'fail', failure, fallback: home };
    }
    case 'denied':
      return { kind: 'fail', failure: input.state, fallback: home };
    case 'unavailable':
      return {
        kind: 'fail',
        failure: input.code === 'location.services_off' ? 'services_off' : 'failed',
        fallback: home,
      };
    case 'position': {
      const point: LngLat = [input.lng, input.lat];
      const area = regionOf(point);
      if (area === null) return { kind: 'fail', failure: 'outside_us', fallback: null };
      if (!coveredAreas.includes(area)) {
        return { kind: 'fail', failure: 'not_covered', fallback: null };
      }
      return { kind: 'fly', point };
    }
  }
}
