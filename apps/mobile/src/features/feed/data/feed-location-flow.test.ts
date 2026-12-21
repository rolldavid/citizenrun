import { describe, it, expect, vi } from 'vitest';
import type { DeviceLocation, PermissionState } from '@/platform/location/types';
import { runFeedLocationFlow } from './feed-location-flow';
import { toastForLocation } from '../view-models/home-location';

// The builder reaches the post feature's index, which draws screens a node test cannot load.
vi.mock('@/features/post', () => ({ canRepost: () => false }));

function setup(permission: PermissionState) {
  const location = {
    supported: true,
    getPermission: () => Promise.resolve(permission),
    requestPermission: vi.fn(() => Promise.resolve<PermissionState>('limited')),
    getCurrentPosition: vi.fn<DeviceLocation['getCurrentPosition']>(() =>
      Promise.resolve({
        kind: 'position' as const,
        lat: 36,
        lng: -87,
        precision: 'approx' as const,
      }),
    ),
  };
  return {
    location,
    setLocation: vi.fn(() => Promise.reject(new TypeError())),
  };
}
describe('device prompt', () => {
  it('never reads a blocked device', async () => {
    const deps = setup('blocked');
    const result = await runFeedLocationFlow(deps, vi.fn());
    expect(toastForLocation(result)).toEqual({ kind: 'location', failure: 'blocked' });
    expect(deps.location.requestPermission).not.toHaveBeenCalled();
    expect(deps.location.getCurrentPosition).not.toHaveBeenCalled();
    expect(deps.setLocation).not.toHaveBeenCalled();
  });
  it('requests access before reading once and keeps coordinates out of failures', async () => {
    const deps = setup('undetermined');
    const status = vi.fn();
    const result = await runFeedLocationFlow(deps, status);
    expect(status.mock.calls).toEqual([['asking'], ['locating']]);
    expect(deps.location.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(deps.setLocation).toHaveBeenCalledExactlyOnceWith({
      lat: 36,
      lng: -87,
      precision: 'approx',
    });
    expect(result).toEqual({ kind: 'failure', failure: 'failed' });
  });
  it('does not ask again when granted and handles disabled services', async () => {
    const deps = setup('granted');
    deps.location.getCurrentPosition.mockResolvedValue({
      kind: 'unavailable',
      code: 'location.services_off',
    });
    expect(await runFeedLocationFlow(deps, vi.fn())).toEqual({
      kind: 'failure',
      failure: 'services_off',
    });
    expect(deps.location.requestPermission).not.toHaveBeenCalled();
    expect(deps.setLocation).not.toHaveBeenCalled();
  });
});
