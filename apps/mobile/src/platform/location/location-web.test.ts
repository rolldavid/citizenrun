import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as WebIndex from './index.web';
import type { DeviceLocation } from './types';

// The web file in unit:mobile with the browser globals it reads stubbed (the test seam's rule for web files).

type Coords = { latitude: number; longitude: number; accuracy: number };
type GeoAnswer = { coords: Coords } | { code: number };
type GeoCall = (
  ok: (position: { coords: Coords }) => void,
  err: (error: { code: number }) => void,
  options: PositionOptions,
) => void;

// Fixture points, no real place's.
const FIX: Coords = { latitude: 1.5, longitude: 2.5, accuracy: 30 };

const geo = {
  answer: { coords: FIX } as GeoAnswer,
  getCurrentPosition: vi.fn<GeoCall>(),
};
const permissionState = { value: 'granted' as PermissionState | 'reject' };
const query = vi.fn((_descriptor: { name: string }) =>
  permissionState.value === 'reject'
    ? Promise.reject(new Error('fixture'))
    : Promise.resolve({ state: permissionState.value }),
);

function stubBrowser(options: { secure?: boolean; geolocation?: boolean; permissions?: boolean }) {
  const nav: Record<string, unknown> = {};
  if (options.geolocation !== false)
    nav.geolocation = { getCurrentPosition: geo.getCurrentPosition };
  if (options.permissions !== false) nav.permissions = { query };
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('window', { isSecureContext: options.secure !== false });
}

/** A fresh page load: `supported` and the hand-over are module state. */
async function load(
  options: { secure?: boolean; geolocation?: boolean; permissions?: boolean } = {},
): Promise<DeviceLocation> {
  stubBrowser(options);
  vi.resetModules();
  return (await vi.importActual<typeof WebIndex>('./index.web')).location;
}

beforeEach(() => {
  geo.answer = { coords: FIX };
  geo.getCurrentPosition.mockReset().mockImplementation((ok, err) => {
    const answer = geo.answer;
    if ('coords' in answer) ok(answer);
    else err(answer);
  });
  permissionState.value = 'granted';
  query.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('location on the web', () => {
  it('reads the permission without prompting', async () => {
    const location = await load();
    expect(location.supported).toBe(true);
    const answers: Record<string, string> = {};
    for (const state of ['granted', 'prompt', 'denied'] as const) {
      permissionState.value = state;
      answers[state] = await location.getPermission();
    }
    expect(answers).toEqual({ granted: 'granted', prompt: 'undetermined', denied: 'blocked' });
    expect(query).toHaveBeenCalledWith({ name: 'geolocation' });
    permissionState.value = 'reject';
    expect(await location.getPermission()).toBe('undetermined');
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('has no permission api', async () => {
    const location = await load({ permissions: false });
    expect(await location.getPermission()).toBe('undetermined');
    // Without a grant it can read, the position comes only through the prompt's hand-over.
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'denied' });
    expect(await location.requestPermission()).toBe('granted');
    expect(await location.getCurrentPosition()).toMatchObject({ kind: 'position' });
  });

  it('asks with the module options', async () => {
    const location = await load();
    await location.getCurrentPosition();
    expect(geo.getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      {
        enableHighAccuracy: false,
        timeout: 15000,
        maximumAge: 600000,
      },
    );
  });

  it('maps the three error codes', async () => {
    const location = await load();
    geo.answer = { code: 1 };
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'blocked' });
    geo.answer = { code: 2 };
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'unavailable',
      code: 'location.unavailable',
    });
    geo.answer = { code: 3 };
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'unavailable',
      code: 'location.timeout',
    });
  });

  it('maps the prompt answers', async () => {
    const location = await load();
    geo.answer = { code: 1 };
    expect(await location.requestPermission()).toBe('blocked');
    geo.answer = { code: 3 };
    expect(await location.requestPermission()).toBe('undetermined');
    geo.answer = { coords: FIX };
    expect(await location.requestPermission()).toBe('granted');
  });

  it('refuses outside a secure context', async () => {
    const location = await load({ secure: false });
    expect(location.supported).toBe(false);
    expect(await location.getPermission()).toBe('unsupported');
    expect(await location.requestPermission()).toBe('unsupported');
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'unavailable',
      code: 'location.insecure_context',
    });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('answers unsupported without geolocation', async () => {
    const location = await load({ geolocation: false });
    expect(location.supported).toBe(false);
    expect(await location.getPermission()).toBe('unsupported');
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'unavailable',
      code: 'location.unsupported',
    });
  });

  it("hands the prompt's fix over for ten seconds", async () => {
    vi.useFakeTimers();
    const location = await load();
    expect(await location.requestPermission()).toBe('granted');
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(9999);
    expect(await location.getCurrentPosition()).toEqual({
      kind: 'position',
      lat: 1.5,
      lng: 2.5,
      precision: 'exact',
    });
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    // Taken once: the next call asks the browser.
    await location.getCurrentPosition();
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(2);

    await location.requestPermission();
    await vi.advanceTimersByTimeAsync(10001);
    expect(vi.getTimerCount()).toBe(0);
    await location.getCurrentPosition();
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(4);
  });

  it("uses the browser's accuracy", async () => {
    const location = await load();
    geo.answer = { coords: { ...FIX, accuracy: 501 } };
    expect(await location.getCurrentPosition()).toMatchObject({ precision: 'approx' });
    geo.answer = { coords: { ...FIX, accuracy: 500 } };
    expect(await location.getCurrentPosition()).toMatchObject({ precision: 'exact' });
  });

  it('never prompts from getCurrentPosition', async () => {
    const location = await load();
    permissionState.value = 'prompt';
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'denied' });
    permissionState.value = 'denied';
    expect(await location.getCurrentPosition()).toEqual({ kind: 'denied', state: 'blocked' });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });
});
