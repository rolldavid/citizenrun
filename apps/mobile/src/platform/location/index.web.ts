import type { PermissionState } from '../shared';

import {
  LAST_KNOWN_MAX_AGE_MS,
  POSITION_TIMEOUT_MS,
  WEB_HANDOVER_MS,
  precisionOf,
} from './precision';
import type { DeviceLocation, PositionOutcome } from './types';

// PM-location on the web: the Geolocation API, read through the Permissions API without prompting.
// The only coordinate kept is the prompt's own fix, for at most WEB_HANDOVER_MS (the hand-over).

const POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: POSITION_TIMEOUT_MS,
  maximumAge: LAST_KNOWN_MAX_AGE_MS,
};

// GeolocationPositionError codes
const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

// Read once when the module loads, so `supported` is a constant.
const secureContext = typeof window !== 'undefined' && window.isSecureContext;
const hasGeolocation = typeof navigator !== 'undefined' && 'geolocation' in navigator;
const supported = hasGeolocation && secureContext;

type Handover = { lat: number; lng: number; accuracy: number; at: number };

let handover: Handover | null = null;
let handoverTimer: ReturnType<typeof setTimeout> | undefined;

function dropHandover(): void {
  clearTimeout(handoverTimer);
  handoverTimer = undefined;
  handover = null;
}

function keepHandover(coords: GeolocationCoordinates): void {
  dropHandover();
  handover = {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracy: coords.accuracy,
    at: Date.now(),
  };
  handoverTimer = setTimeout(dropHandover, WEB_HANDOVER_MS);
}

/** The hand-over when it is younger than WEB_HANDOVER_MS, cleared as it is taken. */
function takeHandover(): PositionOutcome | null {
  const kept = handover;
  dropHandover();
  if (kept === null || Date.now() - kept.at >= WEB_HANDOVER_MS) {
    return null;
  }
  return {
    kind: 'position',
    lat: kept.lat,
    lng: kept.lng,
    precision: precisionOf('granted', kept.accuracy),
  };
}

function getFix(): Promise<GeolocationPosition | GeolocationPositionError> {
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(resolve, resolve, POSITION_OPTIONS);
  });
}

function isError(
  answer: GeolocationPosition | GeolocationPositionError,
): answer is GeolocationPositionError {
  return !('coords' in answer);
}

/** The Permissions API, or null in a browser that has none (a page then reads 'undetermined'). */
function permissionsApi(): Permissions | null {
  const permissions: unknown = Reflect.get(navigator, 'permissions');
  if (typeof permissions !== 'object' || permissions === null) {
    return null;
  }
  return typeof Reflect.get(permissions, 'query') === 'function'
    ? (permissions as Permissions) // the browser's navigator.permissions
    : null;
}

async function getPermission(): Promise<PermissionState> {
  if (!supported) {
    return 'unsupported';
  }
  const permissions = permissionsApi();
  if (permissions === null) {
    return 'undetermined';
  }
  try {
    const status = await permissions.query({ name: 'geolocation' });
    if (status.state === 'granted') return 'granted';
    if (status.state === 'denied') return 'blocked'; // a page cannot prompt again after a refusal
    return 'undetermined';
  } catch {
    return 'undetermined';
  }
}

export const location: DeviceLocation = {
  supported,
  getPermission,
  requestPermission: async () => {
    if (!supported) {
      return 'unsupported';
    }
    const answer = await getFix(); // the browser prompts on this call
    if (!isError(answer)) {
      keepHandover(answer.coords);
      return 'granted';
    }
    return answer.code === PERMISSION_DENIED ? 'blocked' : 'undetermined';
  },
  getCurrentPosition: async () => {
    if (!secureContext) {
      return { kind: 'unavailable', code: 'location.insecure_context' };
    }
    if (!hasGeolocation) {
      return { kind: 'unavailable', code: 'location.unsupported' };
    }
    const kept = takeHandover();
    if (kept !== null) {
      return kept;
    }
    const perm = await getPermission();
    if (perm !== 'granted') {
      // Never prompts: the Geolocation API is not called without a grant.
      return { kind: 'denied', state: perm === 'blocked' ? 'blocked' : 'denied' };
    }
    const answer = await getFix();
    if (!isError(answer)) {
      return {
        kind: 'position',
        lat: answer.coords.latitude,
        lng: answer.coords.longitude,
        precision: precisionOf('granted', answer.coords.accuracy),
      };
    }
    if (answer.code === PERMISSION_DENIED) {
      return { kind: 'denied', state: 'blocked' };
    }
    if (answer.code === TIMEOUT) {
      return { kind: 'unavailable', code: 'location.timeout' };
    }
    return { kind: 'unavailable', code: 'location.unavailable' }; // 2, POSITION_UNAVAILABLE
  },
};

export type * from './types';
