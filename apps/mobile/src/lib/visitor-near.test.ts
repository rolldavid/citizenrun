import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { locationFake } from '@/test/platform/location';
import { storageFake } from '@/test/platform/storage';

import { askWhereVisitorIs, findVisitorNear, resetVisitorNear } from './visitor-near';
import { clearVisitorZip, setVisitorZip, visitorZip } from './visitor-zip';

const nothing = (): void => undefined;

let stub: ApiStub;

function answer(reply: StubRoute['reply']): void {
  stub.use([{ method: 'POST', path: '/v1/geo/near', reply }]);
}

function bodies(): unknown[] {
  return stub.requests.map((request) => request.body);
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  configureTestApiClient({});
  stub = installApiStub([]);
  answer(json(200, { zip: '00034' }));
  locationFake.reset();
  locationFake.scriptPosition({
    kind: 'position',
    lat: 35.784321,
    lng: -78.641234,
    precision: 'exact',
  });
});

afterEach(() => {
  resetVisitorNear();
  clearVisitorZip();
  vi.restoreAllMocks();
});

describe('a press on "Near me"', () => {
  it('sends a rounded position in the body alone and keeps the ZIP code it is given', async () => {
    expect(await findVisitorNear(nothing)).toEqual({ kind: 'found' });
    expect(visitorZip()).toBe('00034');
    expect(bodies()).toEqual([{ lat: 35.78, lng: -78.64 }]);
    expect(stub.requests.map(({ path, query }) => [path, query])).toEqual([['/v1/geo/near', {}]]);
    expect(storageFake.calls).toEqual([]);
  });

  it('asks again after a refusal, and never one the device has blocked', async () => {
    locationFake.scriptPermission('denied');
    locationFake.scriptRequest('denied');
    expect(await findVisitorNear(nothing)).toEqual({ kind: 'permission', state: 'denied' });
    expect(locationFake.calls.map(({ op }) => op)).toEqual(['getPermission', 'requestPermission']);
    locationFake.reset();
    locationFake.scriptPermission('blocked');
    expect(await findVisitorNear(nothing)).toEqual({ kind: 'permission', state: 'blocked' });
    expect(locationFake.calls.map(({ op }) => op)).toEqual(['getPermission']);
    expect(bodies()).toEqual([]);
  });

  it('sends nothing from outside the country', async () => {
    locationFake.scriptPosition({ kind: 'position', lat: 30, lng: -40, precision: 'exact' });
    expect(await findVisitorNear(nothing)).toEqual({ kind: 'nowhere' });
    expect(bodies()).toEqual([]);
  });

  it('says that no place is near, and that the answer did not come', async () => {
    answer(json(200, { zip: null }));
    expect(await findVisitorNear(nothing)).toEqual({ kind: 'nowhere' });
    answer(apiError(429, 'rate_limited'));
    expect(await findVisitorNear(nothing)).toEqual({ kind: 'failed' });
    expect(visitorZip()).toBeNull();
  });

  it('gives way to a ZIP code typed while it looked', async () => {
    const outcome = findVisitorNear(() => {
      setVisitorZip('00099');
    });
    expect(await outcome).toEqual({ kind: 'replaced' });
    expect(visitorZip()).toBe('00099');
  });
});

describe('a press on Explore', () => {
  it('asks once in a visit', async () => {
    locationFake.scriptPermission('undetermined');
    locationFake.scriptRequest('denied');
    askWhereVisitorIs();
    askWhereVisitorIs();
    await settle();
    askWhereVisitorIs();
    await settle();
    expect(locationFake.calls.map(({ op }) => op)).toEqual(['getPermission', 'requestPermission']);
    expect(visitorZip()).toBeNull();
  });

  it.each(['denied', 'blocked', 'unsupported'] as const)(
    'never asks where the permission is %s',
    async (state) => {
      locationFake.scriptPermission(state);
      askWhereVisitorIs();
      await settle();
      expect(locationFake.calls.map(({ op }) => op)).toEqual(['getPermission']);
      expect(bodies()).toEqual([]);
    },
  );

  it('asks nothing where a ZIP code is known, and finds the place where it is allowed', async () => {
    setVisitorZip('00099');
    askWhereVisitorIs();
    await settle();
    expect(locationFake.calls).toEqual([]);
    clearVisitorZip();
    askWhereVisitorIs();
    await settle();
    expect(visitorZip()).toBe('00034');
  });
});
