import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { location as fakeLocation, locationFake } from '@/test/platform/location';

import type * as NativeIndex from './index.native';
import type { PositionOutcome } from './types';

type ExpoPermission = {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
  granted: boolean;
  expires: 'never';
  ios?: { scope: 'whenInUse'; accuracy: 'full' | 'reduced' };
  android?: { accuracy: 'fine' | 'coarse' | 'none' };
};
type Fix = { coords: { latitude: number; longitude: number; accuracy: number | null } };

const lib = vi.hoisted(() => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: vi.fn<() => Promise<unknown>>(),
  requestForegroundPermissionsAsync: vi.fn<() => Promise<unknown>>(),
  hasServicesEnabledAsync: vi.fn<() => Promise<boolean>>(),
  enableNetworkProviderAsync: vi.fn<() => Promise<void>>(),
  getLastKnownPositionAsync: vi.fn<(options: unknown) => Promise<unknown>>(),
  getCurrentPositionAsync: vi.fn<(options: unknown) => Promise<unknown>>(),
}));
const rn = vi.hoisted(() => ({ Platform: { OS: 'ios' } }));

vi.mock('expo-location', () => lib);
vi.mock('react-native', () => rn);

const { location } = await vi.importActual<typeof NativeIndex>('./index.native');

// Fixture points, no real place's.
const FIX_400: Fix = { coords: { latitude: 1.5, longitude: 2.5, accuracy: 400 } };
const FIX_600: Fix = { coords: { latitude: 1.5, longitude: 2.5, accuracy: 600 } };

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

function permission(
  status: ExpoPermission['status'],
  extra: Partial<ExpoPermission> = {},
): ExpoPermission {
  return {
    status,
    canAskAgain: true,
    granted: status === 'granted',
    expires: 'never',
    ...extra,
  };
}

let consoleSpies: MockInstance[] = [];

beforeEach(() => {
  rn.Platform.OS = 'ios';
  for (const fn of [
    lib.getForegroundPermissionsAsync,
    lib.requestForegroundPermissionsAsync,
    lib.hasServicesEnabledAsync,
    lib.enableNetworkProviderAsync,
    lib.getLastKnownPositionAsync,
    lib.getCurrentPositionAsync,
  ]) {
    fn.mockReset();
  }
  lib.getForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
  lib.requestForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
  lib.hasServicesEnabledAsync.mockResolvedValue(true);
  lib.enableNetworkProviderAsync.mockResolvedValue(undefined);
  lib.getLastKnownPositionAsync.mockResolvedValue(null);
  lib.getCurrentPositionAsync.mockResolvedValue(FIX_400);
  consoleSpies = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
});

afterEach(() => {
  // The module logs nothing, whatever the outcome.
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  vi.useRealTimers();
});

describe('location on phones', () => {
  it('is supported', () => {
    expect(location.supported).toBe(true);
  });

  it('maps a reduced iOS grant to limited and its position to approx', async () => {
    const reduced = permission('granted', { ios: { scope: 'whenInUse', accuracy: 'reduced' } });
    lib.getForegroundPermissionsAsync.mockResolvedValue(reduced);
    lib.requestForegroundPermissionsAsync.mockResolvedValue(reduced);
    lib.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 1.5, longitude: 2.5, accuracy: 10 },
    });
    expect(await location.getPermission()).toBe('limited');
    expect(await location.requestPermission()).toBe('limited');
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'position',
      lat: 1.5,
      lng: 2.5,
      precision: 'approx',
    });
  });

  it('maps an approximate Android grant to limited', async () => {
    rn.Platform.OS = 'android';
    lib.getForegroundPermissionsAsync.mockResolvedValue(
      permission('granted', { android: { accuracy: 'coarse' } }),
    );
    expect(await location.getPermission()).toBe('limited');
    lib.getForegroundPermissionsAsync.mockResolvedValue(
      permission('granted', { android: { accuracy: 'fine' } }),
    );
    expect(await location.getPermission()).toBe('granted');
  });

  it('answers exact for a full grant at 400 metres and approx at 600', async () => {
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'position',
      lat: 1.5,
      lng: 2.5,
      precision: 'exact',
    });
    lib.getCurrentPositionAsync.mockResolvedValue(FIX_600);
    expect(await location.getCurrentPosition()).toMatchObject({ precision: 'approx' });
    lib.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 1.5, longitude: 2.5, accuracy: null },
    });
    expect(await location.getCurrentPosition()).toMatchObject({ precision: 'exact' });
  });

  it('asks Android to turn services on once', async () => {
    rn.Platform.OS = 'android';
    lib.hasServicesEnabledAsync.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await location.getCurrentPosition()).toMatchObject({ kind: 'position' });
    expect(lib.enableNetworkProviderAsync).toHaveBeenCalledTimes(1);
    expect(lib.hasServicesEnabledAsync).toHaveBeenCalledTimes(2);
  });

  it('answers services_off when Android services stay off or the dialog is refused', async () => {
    rn.Platform.OS = 'android';
    lib.hasServicesEnabledAsync.mockResolvedValue(false);
    const off: PositionOutcome = { kind: 'unavailable', code: 'location.services_off' };
    expect(await location.getCurrentPosition()).toEqual(off);
    expect(lib.enableNetworkProviderAsync).toHaveBeenCalledTimes(1);
    lib.enableNetworkProviderAsync.mockRejectedValue(new Error('fixture: refused'));
    expect(await location.getCurrentPosition()).toEqual(off);
    expect(lib.enableNetworkProviderAsync).toHaveBeenCalledTimes(2);
    expect(lib.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('answers services_off when services stay off', async () => {
    lib.hasServicesEnabledAsync.mockResolvedValue(false);
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'unavailable',
      code: 'location.services_off',
    });
    expect(lib.enableNetworkProviderAsync).not.toHaveBeenCalled();
    expect(lib.getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('prefers the last known position', async () => {
    lib.getLastKnownPositionAsync.mockResolvedValue(FIX_600);
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'position',
      lat: 1.5,
      lng: 2.5,
      precision: 'approx',
    });
    expect(lib.getLastKnownPositionAsync).toHaveBeenCalledWith({
      maxAge: 600000,
      requiredAccuracy: 500,
    });
    expect(lib.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('falls back to a balanced fix', async () => {
    expect(await location.getCurrentPosition()).toMatchObject({ kind: 'position' });
    expect(lib.getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
    expect(lib.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: lib.Accuracy.Balanced });
  });

  it('times out after 15 seconds', async () => {
    vi.useFakeTimers();
    lib.getCurrentPositionAsync.mockReturnValue(new Promise(() => undefined));
    let outcome: PositionOutcome | null = null;
    void location.getCurrentPosition().then((answer) => {
      outcome = answer;
    });
    await vi.advanceTimersByTimeAsync(0); // the steps before the fix
    await vi.advanceTimersByTimeAsync(14999);
    expect(outcome).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toEqual({ kind: 'unavailable', code: 'location.timeout' });
  });

  it('clears the timer when the fix wins', async () => {
    vi.useFakeTimers();
    expect(await location.getCurrentPosition()).toMatchObject({ kind: 'position' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('maps a thrown error to unavailable without its message', async () => {
    const unavailable = { kind: 'unavailable', code: 'location.unavailable' };
    lib.getCurrentPositionAsync.mockRejectedValue(new Error('fixture: secret library detail'));
    expect(await location.getCurrentPosition()).toStrictEqual(unavailable);
    lib.getLastKnownPositionAsync.mockRejectedValue(new Error('fixture'));
    expect(await location.getCurrentPosition()).toStrictEqual(unavailable);
    lib.getForegroundPermissionsAsync.mockRejectedValue(new Error('fixture'));
    expect(await location.getCurrentPosition()).toStrictEqual(unavailable);
    const error: unknown = await location.getPermission().then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({ module: 'location', code: 'location.unavailable' });
    expect(String(error)).not.toContain('fixture');
  });

  it('answers denied without prompting', async () => {
    lib.getForegroundPermissionsAsync.mockResolvedValue(
      permission('denied', { canAskAgain: false }),
    );
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'blocked' });
    lib.getForegroundPermissionsAsync.mockResolvedValue(permission('denied'));
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'denied' });
    lib.getForegroundPermissionsAsync.mockResolvedValue(permission('undetermined'));
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'denied' });
    expect(lib.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(lib.hasServicesEnabledAsync).not.toHaveBeenCalled();
    expect(lib.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('asks the permission only through requestPermission', async () => {
    lib.requestForegroundPermissionsAsync.mockResolvedValue(
      permission('denied', { canAskAgain: false }),
    );
    expect(await location.requestPermission()).toBe('blocked');
    expect(lib.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });
});

describe('the location fake', () => {
  it('answers the common path with no scripting', async () => {
    expect(fakeLocation.supported).toBe(true);
    expect(await fakeLocation.getPermission()).toBe('granted');
    expect(await fakeLocation.requestPermission()).toBe('granted');
    expect(await fakeLocation.getCurrentPosition()).toEqual({
      kind: 'position',
      lat: 0,
      lng: 0,
      precision: 'exact',
    });
  });

  it('answers denied while the permission is not a grant', async () => {
    locationFake.scriptPermission('undetermined');
    expect(await fakeLocation.getCurrentPosition()).toEqual({ kind: 'denied', state: 'denied' });
    locationFake.scriptPermission('blocked');
    expect(await fakeLocation.getCurrentPosition()).toEqual({ kind: 'denied', state: 'blocked' });
    locationFake.scriptPermission('limited');
    locationFake.scriptPosition({ kind: 'unavailable', code: 'location.timeout' });
    expect(await fakeLocation.getCurrentPosition()).toEqual({
      kind: 'unavailable',
      code: 'location.timeout',
    });
  });

  it('keeps a granted request as the permission until reset', async () => {
    locationFake.scriptPermission('undetermined');
    locationFake.scriptRequest('limited');
    expect(await fakeLocation.requestPermission()).toBe('limited');
    expect(await fakeLocation.getPermission()).toBe('limited');
    locationFake.scriptPermission('undetermined');
    locationFake.scriptRequest('blocked');
    expect(await fakeLocation.requestPermission()).toBe('blocked');
    expect(await fakeLocation.getPermission()).toBe('undetermined');
    locationFake.reset();
    expect(await fakeLocation.getPermission()).toBe('granted');
    expect(locationFake.calls).toEqual([{ op: 'getPermission' }]);
  });

  it('records the operation only, never a coordinate', async () => {
    locationFake.scriptPosition({ kind: 'position', lat: 12.345, lng: 67.891, precision: 'exact' });
    await fakeLocation.getPermission();
    await fakeLocation.requestPermission();
    await fakeLocation.getCurrentPosition();
    expect(locationFake.calls).toEqual([
      { op: 'getPermission' },
      { op: 'requestPermission' },
      { op: 'getCurrentPosition' },
    ]);
    expect(JSON.stringify(locationFake.calls)).not.toMatch(/12\.345|67\.891/);
  });
});
