import * as Location from 'expo-location';
import { Platform } from 'react-native';

import { PlatformError, fromExpoPermission } from '../shared';
import type { PermissionState } from '../shared';

import {
  EXACT_ACCURACY_METRES,
  LAST_KNOWN_MAX_AGE_MS,
  POSITION_TIMEOUT_MS,
  precisionOf,
} from './precision';
import type { DeviceLocation, PositionOutcome } from './types';

// PM-location on iOS and Android (D-171): foreground only, last known first, then a balanced fix.
// Nothing here logs or keeps a coordinate; the position goes to the caller only.

const TIMED_OUT: PositionOutcome = { kind: 'unavailable', code: 'location.timeout' };
const UNAVAILABLE: PositionOutcome = { kind: 'unavailable', code: 'location.unavailable' };
const SERVICES_OFF: PositionOutcome = { kind: 'unavailable', code: 'location.services_off' };

/** iOS reduced accuracy or Android approximate location: a grant with less than asked. */
function permissionOf(res: Location.LocationPermissionResponse): PermissionState {
  const limited = res.ios?.accuracy === 'reduced' || res.android?.accuracy === 'coarse';
  return fromExpoPermission(res, limited);
}

async function readPermission(): Promise<PermissionState> {
  try {
    return permissionOf(await Location.getForegroundPermissionsAsync());
  } catch {
    throw new PlatformError('location', 'location.unavailable'); // never the library's error
  }
}

/** True once the device's location services are on; Android asks the system once to turn them on. */
async function servicesOn(): Promise<boolean> {
  if (await Location.hasServicesEnabledAsync()) {
    return true;
  }
  if (Platform.OS !== 'android') {
    return false;
  }
  try {
    await Location.enableNetworkProviderAsync(); // the system's own dialog; a refusal throws
  } catch {
    return false;
  }
  return Location.hasServicesEnabledAsync();
}

/** A balanced fix raced against the timeout; the timer is cleared whichever wins. */
async function freshFix(): Promise<Location.LocationObject | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, POSITION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function currentPosition(): Promise<PositionOutcome> {
  const perm = await readPermission();
  if (perm !== 'granted' && perm !== 'limited') {
    return { kind: 'denied', state: perm === 'blocked' ? 'blocked' : 'denied' };
  }
  if (!(await servicesOn())) {
    return SERVICES_OFF;
  }
  const fix =
    (await Location.getLastKnownPositionAsync({
      maxAge: LAST_KNOWN_MAX_AGE_MS,
      requiredAccuracy: EXACT_ACCURACY_METRES,
    })) ?? (await freshFix());
  if (fix === null) {
    return TIMED_OUT;
  }
  return {
    kind: 'position',
    lat: fix.coords.latitude,
    lng: fix.coords.longitude,
    precision: precisionOf(perm, fix.coords.accuracy ?? null),
  };
}

export const location: DeviceLocation = {
  supported: true,
  getPermission: readPermission,
  requestPermission: async () => {
    try {
      // Android asks for precise and approximate together, so the system offers approximate.
      return permissionOf(await Location.requestForegroundPermissionsAsync());
    } catch {
      throw new PlatformError('location', 'location.unavailable');
    }
  },
  getCurrentPosition: async () => {
    try {
      return await currentPosition();
    } catch {
      return UNAVAILABLE; // the library's error, message and stack stay here
    }
  },
};

export type * from './types';
