import type { GeoSuggestion, LocationResult } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache } from '@/features/system';
import { advanceSession } from '@/lib/session-generation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { location } from '@/platform/location';
import { session } from '@/platform/session';
import { ageAssuranceFake } from '@/test/platform/age-assurance';
import { linksFake } from '@/test/platform/links';
import { locationFake } from '@/test/platform/location';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useLocationFlow } from './use-location-flow';
import type { LocationFlowOptions } from './use-location-flow';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

/** What happens on the device by the time the account's answer has been read. */
const meanwhile = vi.hoisted(() => ({ run: null as (() => void) | null }));

vi.mock('@/features/system/data/me-answer', async (importOriginal) => {
  const actual = await importOriginal<{ meOf: (value: unknown) => unknown }>();
  return {
    meOf: (value: unknown) => {
      meanwhile.run?.();
      return actual.meOf(value);
    },
  };
});

const ME = fixtureMe({ onboardingStep: 'done' });
const MATCHED: LocationResult = {
  outcome: 'matched',
  territory: null,
  districts: [],
  exactDistrictCount: 0,
  officeCount: 0,
  me: ME,
};
const ADDRESS = '100 Fixture Street, Fixture City';

function suggestion(index: number): GeoSuggestion {
  return {
    label: `${String(100 + index * 2)} Fixture Street, Fixture City, ZZ 00001`,
    lat: 35.123456 + index,
    lng: -78.654321 - index,
    precision: index === 2 ? 'approx' : 'exact',
    kind: 'address',
  };
}

function page(count: number, attribution: 'geoapify' | null = 'geoapify'): unknown {
  return {
    items: Array.from({ length: count }, (_, index) => suggestion(index)),
    nextCursor: null,
    attribution: count === 0 ? null : attribution,
  };
}

let stub: ApiStub;
let calls: { matched: LocationResult[]; uncovered: string[]; unavailable: number };

function answer(routes: {
  suggest?: StubReply | ((request: RecordedRequest, index: number) => StubReply);
  setLocation?: StubReply | ((request: RecordedRequest, index: number) => StubReply);
  age?: StubReply;
}): void {
  stub.use([
    { method: 'POST', path: '/v1/geo/autocomplete', reply: routes.suggest ?? json(200, page(5)) },
    { method: 'PUT', path: '/v1/me/location', reply: routes.setLocation ?? json(200, MATCHED) },
    { method: 'POST', path: '/v1/me/age', reply: routes.age ?? json(200, ME) },
  ]);
}

function mount() {
  const options: LocationFlowOptions = {
    onMatched: (result) => {
      calls.matched.push(result);
    },
    onNotCoveredYet: (_result, territory) => {
      calls.uncovered.push(territory);
    },
    onStateUnavailable: () => {
      calls.unavailable += 1;
    },
  };
  return renderHookWithClient(() => useLocationFlow(options));
}

type Hook = ReturnType<typeof mount>;

function requestsTo(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

/** Holds every request until released; the stub answers it then. */
function holdRequests(): { count: () => number; release: (index: number) => void } {
  const inner = globalThis.fetch;
  const held: (() => void)[] = [];
  vi.stubGlobal(
    'fetch',
    (input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        held.push(() => {
          inner(input, init).then(resolve, reject);
        });
      }),
  );
  return {
    count: () => held.length,
    release: (index) => {
      held[index]?.();
    },
  };
}

async function loadSuggestions(hook: Hook): Promise<void> {
  act(() => {
    hook.result.current.onQueryChange('Fixt');
  });
  await waitFor(() => {
    expect(hook.result.current.suggestions.status).toBe('ready');
  });
}

beforeEach(() => {
  stub = installApiStub([]);
  answer({});
  configureTestApiClient();
  calls = { matched: [], uncovered: [], unavailable: 0 };
});

afterEach(() => {
  meanwhile.run = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useLocationFlow suggestions', () => {
  it('asks at once for the text the field passes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const hook = mount();

    act(() => {
      hook.result.current.onQueryChange('Fixt');
    });
    expect(hook.result.current.suggestions.status).toBe('loading');
    await act(async () => {
      for (let turn = 0; turn < 20; turn += 1) {
        await Promise.resolve();
      }
    });

    // No timer has run: the request left with the call itself
    expect(requestsTo('POST', '/v1/geo/autocomplete').map((request) => request.body)).toEqual([
      { q: 'Fixt', kind: 'address' },
    ]);
  });

  it('asks nothing for two characters or an empty text', async () => {
    const gate = holdRequests();
    const hook = mount();

    act(() => {
      hook.result.current.onQueryChange('Fixt');
    });
    await waitFor(() => {
      expect(gate.count()).toBe(1);
    });
    act(() => {
      hook.result.current.onQueryChange('Fi');
    });
    expect(hook.result.current.suggestions).toEqual({
      status: 'idle',
      items: [],
      attribution: null,
    });
    act(() => {
      hook.result.current.onQueryChange('');
    });
    expect(gate.count()).toBe(1);

    // The answer to 'Fixt' arrives after the text went under three characters
    gate.release(0);
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(hook.result.current.suggestions.status).toBe('idle');
    expect(hook.result.current.suggestions.items).toEqual([]);
  });

  it('drops an older answer', async () => {
    answer({
      suggest: (request) =>
        json(200, (request.body as { q: string }).q === 'Fixt' ? page(2) : page(4)),
    });
    const gate = holdRequests();
    const hook = mount();

    act(() => {
      hook.result.current.onQueryChange('Fixt');
    });
    act(() => {
      hook.result.current.onQueryChange('Fixture');
    });
    await waitFor(() => {
      expect(gate.count()).toBe(2);
    });
    gate.release(1);
    await waitFor(() => {
      expect(hook.result.current.suggestions.status).toBe('ready');
    });
    gate.release(0);
    await waitFor(() => {
      expect(stub.requests).toHaveLength(2);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(hook.result.current.suggestions.items.map((item) => item.id)).toEqual([
      's0',
      's1',
      's2',
      's3',
    ]);
  });

  it('shows ready rows with the provider credit and no point', async () => {
    const hook = mount();
    await loadSuggestions(hook);

    expect(hook.result.current.suggestions).toEqual({
      status: 'ready',
      items: [0, 1, 2, 3, 4].map((index) => ({
        id: `s${String(index)}`,
        label: suggestion(index).label,
        kind: 'address',
      })),
      attribution: 'geoapify',
    });
  });

  it('shows unavailable when suggestions fail', async () => {
    answer({ suggest: apiError(500, 'internal') });
    const hook = mount();
    act(() => {
      hook.result.current.onQueryChange('Fixt');
    });

    await waitFor(() => {
      expect(hook.result.current.suggestions.status).toBe('unavailable');
    });
    expect(hook.result.current.suggestions.items).toEqual([]);
  });

  it('shows ready with no items in development', async () => {
    answer({ suggest: json(200, page(0)) });
    const hook = mount();
    await loadSuggestions(hook);

    expect(hook.result.current.suggestions).toEqual({
      status: 'ready',
      items: [],
      attribution: null,
    });
  });

  it('shows unavailable for a text over the suggestion limit, and asks nothing', () => {
    const hook = mount();
    act(() => {
      hook.result.current.onQueryChange('a'.repeat(101));
    });

    expect(hook.result.current.suggestions.status).toBe('unavailable');
    expect(stub.requests).toEqual([]);
  });
});

describe('useLocationFlow sending', () => {
  it("sends a picked suggestion's point", async () => {
    const hook = mount();
    await loadSuggestions(hook);

    act(() => {
      hook.result.current.onSelectSuggestion('s2');
    });
    await waitFor(() => {
      expect(calls.matched).toHaveLength(1);
    });

    const third = suggestion(2);
    expect(requestsTo('PUT', '/v1/me/location').map((request) => request.body)).toEqual([
      { lat: third.lat, lng: third.lng, precision: 'approx' },
    ]);
    const held = JSON.stringify(hook.result.current);
    expect(held).not.toContain(String(third.lat));
    expect(held).not.toContain(String(third.lng));
    expect(hook.result.current.submit).toEqual({
      status: 'idle',
      errorCode: null,
      retryAfterSeconds: null,
    });
    // The points went with the send: the same row sends nothing more
    act(() => {
      hook.result.current.onSelectSuggestion('s2');
    });
    expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(1);
  });

  it('ignores an unknown suggestion', () => {
    const hook = mount();
    act(() => {
      hook.result.current.onSelectSuggestion('s9');
    });
    expect(stub.requests).toEqual([]);
  });

  it('sends a typed address', async () => {
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(`  ${ADDRESS}  `);
    });
    expect(hook.result.current.submit.status).toBe('sending');
    expect(hook.result.current.busy).toBe(true);

    await waitFor(() => {
      expect(calls.matched).toEqual([MATCHED]);
    });
    expect(requestsTo('PUT', '/v1/me/location').map((request) => request.body)).toEqual([
      { address: ADDRESS },
    ]);
    expect(hook.result.current.busy).toBe(false);
  });

  it('ignores fewer than three characters', () => {
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(' ab ');
    });
    expect(stub.requests).toEqual([]);
    expect(hook.result.current.submit.status).toBe('idle');
  });

  it('sends once for two presses in a row', async () => {
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(calls.matched).toHaveLength(1);
    });
    expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(1);
  });

  it('shows a refusal and clears a field message when the text changes', async () => {
    answer({ setLocation: apiError(422, 'need_street_address') });
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress('27701');
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('need_street_address');
    });
    expect(hook.result.current.submit.status).toBe('idle');

    act(() => {
      hook.result.current.onQueryChange('');
    });
    expect(hook.result.current.submit.errorCode).toBeNull();
  });

  it('a refused send takes the suggestion rows away with their points', async () => {
    answer({ setLocation: apiError(422, 'outside_us') });
    const hook = mount();
    await loadSuggestions(hook);
    act(() => {
      hook.result.current.onSelectSuggestion('s1');
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('outside_us');
    });
    // No row is left on screen that a tap could not send.
    expect(hook.result.current.suggestions.items).toEqual([]);
    expect(hook.result.current.suggestions.status).toBe('idle');
    // A new text brings rows that send again.
    await loadSuggestions(hook);
    act(() => {
      hook.result.current.onSelectSuggestion('s1');
    });
    await waitFor(() => {
      expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(2);
    });
  });

  it('shows a wait for a rate limit', async () => {
    answer({ setLocation: apiError(429, 'rate_limited', { retryAfterSeconds: 120 }) });
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.submit).toEqual({
        status: 'idle',
        errorCode: 'rate_limited',
        retryAfterSeconds: 120,
      });
    });
  });

  it('hands the uncovered territory and the unavailable state to the screen', async () => {
    answer({
      setLocation: (_request, index) =>
        index === 0
          ? json(200, { ...MATCHED, outcome: 'not_covered_yet', territory: 'GU' })
          : apiError(403, 'unavailable_in_state'),
    });
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(calls.uncovered).toEqual(['GU']);
    });
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(calls.unavailable).toBe(1);
    });
    expect(calls.matched).toEqual([]);
  });

  it('sets an error from outside the flow', () => {
    const hook = mount();
    act(() => {
      hook.result.current.setSubmitError('rate_limited', 60);
    });
    expect(hook.result.current.submit).toEqual({
      status: 'idle',
      errorCode: 'rate_limited',
      retryAfterSeconds: 60,
    });
  });
});

describe('useLocationFlow device location', () => {
  it('asks for permission only when pressed', async () => {
    locationFake.scriptPermission('undetermined');
    locationFake.scriptRequest('granted');
    locationFake.scriptPosition({
      kind: 'position',
      lat: 35.994,
      lng: -78.899,
      precision: 'exact',
    });
    const hook = mount();
    expect(locationFake.calls).toEqual([]);
    expect(hook.result.current.device).toEqual({
      supported: true,
      settingsSupported: true,
      status: 'idle',
      failure: null,
    });

    act(() => {
      hook.result.current.onUseDevice();
    });
    expect(hook.result.current.device.status).toBe('asking');
    expect(hook.result.current.busy).toBe(true);
    await waitFor(() => {
      expect(calls.matched).toHaveLength(1);
    });

    expect(locationFake.calls).toEqual([
      { op: 'getPermission' },
      { op: 'requestPermission' },
      { op: 'getCurrentPosition' },
    ]);
    expect(requestsTo('PUT', '/v1/me/location').map((request) => request.body)).toEqual([
      { lat: 35.994, lng: -78.899, precision: 'exact' },
    ]);
    expect(hook.result.current.device.status).toBe('idle');
    expect(JSON.stringify(hook.result.current)).not.toContain('35.994');
  });

  it('never asks when blocked', async () => {
    locationFake.scriptPermission('blocked');
    const hook = mount();
    act(() => {
      hook.result.current.onUseDevice();
    });
    await waitFor(() => {
      expect(hook.result.current.device.failure).toBe('blocked');
    });
    expect(hook.result.current.device.status).toBe('idle');
    expect(locationFake.calls).toEqual([{ op: 'getPermission' }]);
    expect(stub.requests).toEqual([]);
  });

  it('shows the denied failure', async () => {
    locationFake.scriptPermission('undetermined');
    locationFake.scriptRequest('denied');
    const hook = mount();
    act(() => {
      hook.result.current.onUseDevice();
    });
    await waitFor(() => {
      expect(hook.result.current.device.failure).toBe('denied');
    });
    expect(locationFake.calls).toEqual([{ op: 'getPermission' }, { op: 'requestPermission' }]);
    expect(stub.requests).toEqual([]);
  });

  it('shows services_off and failed', async () => {
    locationFake.scriptPosition({ kind: 'unavailable', code: 'location.services_off' });
    const hook = mount();
    act(() => {
      hook.result.current.onUseDevice();
    });
    await waitFor(() => {
      expect(hook.result.current.device.failure).toBe('services_off');
    });

    locationFake.scriptPosition({ kind: 'unavailable', code: 'location.timeout' });
    act(() => {
      hook.result.current.onUseDevice();
    });
    // A new press clears the last failure
    expect(hook.result.current.device.failure).toBeNull();
    await waitFor(() => {
      expect(hook.result.current.device.failure).toBe('failed');
    });
    expect(hook.result.current.device.status).toBe('idle');
    expect(stub.requests).toEqual([]);
  });

  it('where one person stands is not sent for the next one', async () => {
    const asked = vi.spyOn(location, 'getCurrentPosition').mockImplementationOnce(async () => {
      await session.endLocal('logout');
      return { kind: 'position', lat: 36.1, lng: -79.2, precision: 'exact' };
    });
    answer({});
    const hook = mount();
    act(() => {
      hook.result.current.onUseDevice();
    });
    await waitFor(() => {
      expect(asked).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(hook.result.current.device.status).toBe('idle');
    });
    expect(requestsTo('PUT', '/v1/me/location')).toEqual([]);
    expect(calls.matched).toEqual([]);
    asked.mockRestore();
  });

  it('sends the device position with its precision', async () => {
    locationFake.scriptPosition({ kind: 'position', lat: 36.1, lng: -79.2, precision: 'approx' });
    const hook = mount();
    act(() => {
      hook.result.current.onUseDevice();
    });
    await waitFor(() => {
      expect(calls.matched).toHaveLength(1);
    });
    expect(requestsTo('PUT', '/v1/me/location').map((request) => request.body)).toEqual([
      { lat: 36.1, lng: -79.2, precision: 'approx' },
    ]);
  });

  it('does nothing where the device has no location', () => {
    locationFake.setSupported(false);
    const hook = mount();
    expect(hook.result.current.device.supported).toBe(false);
    act(() => {
      hook.result.current.onUseDevice();
    });
    expect(locationFake.calls).toEqual([]);
  });
});

describe('useLocationFlow age signal', () => {
  it('retries once after the store signal', async () => {
    answer({
      setLocation: (_request, index) =>
        index === 0 ? apiError(422, 'age_signal_required') : json(200, MATCHED),
    });
    ageAssuranceFake.scriptSignal({ kind: 'adult', tier: 'confirmed' });
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(calls.matched).toHaveLength(1);
    });

    expect(requestsTo('POST', '/v1/me/age').map((request) => request.body)).toEqual([
      { result: 'adult', sourceTier: 'confirmed' },
    ]);
    expect(requestsTo('PUT', '/v1/me/location').map((request) => request.body)).toEqual([
      { address: ADDRESS },
      { address: ADDRESS },
    ]);
    expect(ageAssuranceFake.calls).toEqual([{ op: 'requestStoreSignal' }]);
    expect(readMeFromCache(hook.client)).toEqual(ME);
    expect(hook.result.current.submit.errorCode).toBeNull();
  });

  it('keeps nothing and sends nothing for a person who left while the answer was read', async () => {
    answer({ setLocation: apiError(422, 'age_signal_required') });
    ageAssuranceFake.scriptSignal({ kind: 'adult', tier: 'confirmed' });
    const hook = mount();
    meanwhile.run = () => {
      advanceSession();
    };
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('age_signal_required');
    });
    expect(requestsTo('POST', '/v1/me/age')).toHaveLength(1);
    expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(1);
    expect(readMeFromCache(hook.client)).toBeNull();
  });

  it('stops after a second refusal', async () => {
    answer({ setLocation: apiError(422, 'age_signal_required') });
    ageAssuranceFake.scriptSignal({ kind: 'adult', tier: 'declared' });
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('age_signal_required');
    });
    expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(2);
    expect(requestsTo('POST', '/v1/me/age')).toHaveLength(1);
    expect(calls.matched).toEqual([]);
  });

  it('shows the age notice on the web', async () => {
    answer({ setLocation: apiError(422, 'age_signal_required') });
    ageAssuranceFake.setStoreSignalSupported(false);
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('age_signal_required');
    });
    expect(requestsTo('POST', '/v1/me/age')).toEqual([]);
    expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(1);
    expect(ageAssuranceFake.calls).toEqual([]);
  });

  it('shows the age notice for a store signal that is not adult', async () => {
    answer({ setLocation: apiError(422, 'age_signal_required') });
    ageAssuranceFake.scriptSignal({ kind: 'unavailable' });
    const hook = mount();
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('age_signal_required');
    });
    expect(requestsTo('POST', '/v1/me/age')).toEqual([]);
    expect(requestsTo('PUT', '/v1/me/location')).toHaveLength(1);
  });
});

describe('useLocationFlow offline and settings', () => {
  it('does nothing offline', async () => {
    const hook = mount();
    await loadSuggestions(hook);
    const before = stub.requests.length;
    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current.offline).toBe(true);

    act(() => {
      hook.result.current.onUseDevice();
      hook.result.current.onSubmitAddress(ADDRESS);
      hook.result.current.onSelectSuggestion('s0');
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toHaveLength(before);
    expect(locationFake.calls).toEqual([]);
    expect(hook.result.current.submit.status).toBe('idle');
  });

  it('opens the app settings', () => {
    const hook = mount();
    act(() => {
      hook.result.current.onOpenSettings();
    });
    expect(linksFake.calls).toEqual([{ op: 'openAppSettings' }]);
  });

  it('reports the settings flag', () => {
    linksFake.setAppSettingsSupported(false);
    const hook = mount();
    expect(hook.result.current.device.settingsSupported).toBe(false);
  });
});
