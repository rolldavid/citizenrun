import type { PermissionState } from '@/platform/shared';
import type { DeviceLocation, PositionOutcome } from '@/platform/location/types';

/** Never coordinates. */
export type LocationFakeCall =
  { op: 'getPermission' } | { op: 'requestPermission' } | { op: 'getCurrentPosition' };

// A fixture point, obviously not a place.
const DEFAULT_POSITION: PositionOutcome = { kind: 'position', lat: 0, lng: 0, precision: 'exact' };

const calls: LocationFakeCall[] = [];
const state: {
  supported: boolean;
  permission: PermissionState;
  request: PermissionState;
  position: PositionOutcome;
} = {
  supported: true,
  permission: 'granted',
  request: 'granted',
  position: DEFAULT_POSITION,
};

function isGrant(permission: PermissionState): permission is 'granted' | 'limited' {
  return permission === 'granted' || permission === 'limited';
}

export const location: DeviceLocation = {
  get supported() {
    return state.supported;
  },
  getPermission: () => {
    calls.push({ op: 'getPermission' });
    return Promise.resolve(state.permission);
  },
  requestPermission: () => {
    calls.push({ op: 'requestPermission' });
    // A grant becomes the system's state, as on a device.
    if (isGrant(state.request)) {
      state.permission = state.request;
    }
    return Promise.resolve(state.request);
  },
  getCurrentPosition: () => {
    calls.push({ op: 'getCurrentPosition' });
    // Never prompts: without a grant the answer is denied, as the real module's.
    if (!isGrant(state.permission)) {
      return Promise.resolve<PositionOutcome>({
        kind: 'denied',
        state: state.permission === 'blocked' ? 'blocked' : 'denied',
      });
    }
    return Promise.resolve(state.position);
  },
};

export const locationFake = {
  calls: calls as readonly LocationFakeCall[],
  /** The answer of getPermission (default 'granted'). */
  scriptPermission: (permission: PermissionState): void => {
    state.permission = permission;
  },
  /** The answer of requestPermission (default 'granted'); a grant also becomes getPermission's answer. */
  scriptRequest: (permission: PermissionState): void => {
    state.request = permission;
  },
  /** The answer of getCurrentPosition while the permission is a grant. */
  scriptPosition: (outcome: PositionOutcome): void => {
    state.position = outcome;
  },
  setSupported: (value: boolean): void => {
    state.supported = value;
  },
  reset: (): void => {
    calls.length = 0;
    state.supported = true;
    state.permission = 'granted';
    state.request = 'granted';
    state.position = DEFAULT_POSITION;
  },
};
