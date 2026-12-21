import { MAP_LEGEND } from '@citizenrun/shared';
import type { Coverage, MapMeta, OfficeType } from '@citizenrun/shared';
import { waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIXTURE_LIVE_STYLE_URL, exploreFixtures } from '@/features/explore/fixtures';
import type { ExploreViewModel } from '@/features/explore';
import { locationFixtures, revealFixtures } from '@/features/onboarding/fixtures';
import type { DistrictRevealViewModel, OnboardingLocationViewModel } from '@/features/onboarding';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderWithProviders } from '@/test/render';

import { withLiveExploreMap, withLiveRevealMap } from './live-map';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Nothing here loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const TILES = 'https://api.example.test/tiles/t0live000001';

/** The running stack's E-TILE-05, as the stub answers it. */
const STACK_META: MapMeta = {
  tileVersion: 't0live000001',
  styles: {
    light: 'https://api.example.test/map/style-light.json?v=t0live000001',
    dark: 'https://api.example.test/map/style-dark.json?v=t0live000001',
  },
  sources: [
    { id: 'cr-offices', layer: 'offices', level: null, minzoom: 3, maxzoom: 14, tiles: TILES },
    {
      id: 'cr-districts-federal',
      layer: 'districts',
      level: 'federal',
      minzoom: 3,
      maxzoom: 10,
      tiles: TILES,
    },
    {
      id: 'cr-districts-state',
      layer: 'districts',
      level: 'state',
      minzoom: 7,
      maxzoom: 10,
      tiles: TILES,
    },
    {
      id: 'cr-districts-county',
      layer: 'districts',
      level: 'county',
      minzoom: 5,
      maxzoom: 10,
      tiles: TILES,
    },
    {
      id: 'cr-districts-local',
      layer: 'districts',
      level: 'local',
      minzoom: 8,
      maxzoom: 12,
      tiles: TILES,
    },
    { id: 'cr-mask', layer: 'mask', level: null, minzoom: 3, maxzoom: 10, tiles: TILES },
  ],
  clusterBelowZoom: 11,
  legend: {
    opportunity: [...MAP_LEGEND.opportunity],
    ease: [...MAP_LEGEND.ease],
    payBandsCents: [...MAP_LEGEND.payBandsCents],
    deadlineDays: [...MAP_LEGEND.deadlineDays],
  },
};

const STACK_COVERAGE: Coverage = { states: ['ZZ'], areas: ['lower48', 'hawaii'] };

const STACK_TYPES: readonly OfficeType[] = [
  {
    id: 'city-council',
    name: 'Fixture office type',
    level: 'local',
    illustration: 'city-council',
    electorate: 'public',
  },
];

let stub: ApiStub;

function answerWith(meta: ReturnType<typeof json>): void {
  stub.use([
    { method: 'GET', path: '/v1/map/meta', reply: meta },
    { method: 'GET', path: '/v1/coverage', reply: json(200, STACK_COVERAGE) },
    {
      method: 'GET',
      path: '/v1/office-types',
      reply: json(200, { items: STACK_TYPES, nextCursor: null }),
    },
  ]);
}

/** Draws a fixture through the wrapper and returns the view-models the view was given. */
function drawLive(vm: ExploreViewModel): ExploreViewModel[] {
  const drawn: ExploreViewModel[] = [];
  function Probe(props: { vm: ExploreViewModel }): JSX.Element {
    drawn.push(props.vm);
    return <></>;
  }
  const Live = withLiveExploreMap(Probe);
  renderWithProviders(<Live vm={vm} />);
  return drawn;
}

function mapOf(
  vm: ExploreViewModel | undefined,
): Extract<ExploreViewModel, { status: 'ready' }>['data']['map'] {
  if (vm?.status !== 'ready') throw new Error('the view was not given a ready view-model');
  return vm.data.map;
}

function ready(vm: ExploreViewModel): Extract<ExploreViewModel, { status: 'ready' }> {
  if (vm.status !== 'ready') throw new Error('not a ready fixture');
  return vm;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  answerWith(json(200, STACK_META));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('withLiveExploreMap', () => {
  it("draws a live fixture with the stack's MapMeta, Coverage and office types", async () => {
    const fixture = ready(exploreFixtures.exploreMap);
    const drawn = drawLive(fixture);
    expect(mapOf(drawn[0])).toMatchObject({ status: 'loading', props: null });
    await waitFor(() => {
      expect(mapOf(drawn.at(-1)).props?.meta).toEqual(STACK_META);
    });
    const map = mapOf(drawn.at(-1));
    const before = fixture.data.map.props;
    expect(map.status).toBe('ready');
    expect(map.props).toEqual({
      ...before,
      meta: STACK_META,
      coverage: STACK_COVERAGE,
      officeTypes: STACK_TYPES,
    });
    // Nothing but the map's props changed.
    const last = ready(drawn.at(-1) ?? fixture);
    expect({ ...last.data, map: null }).toEqual({ ...fixture.data, map: null });
    expect({ ...map, props: null }).toEqual({ ...fixture.data.map, props: null });
  });

  it('points a broken fixture at a style the stack does not serve', async () => {
    const drawn = drawLive(exploreFixtures.exploreMapError);
    await waitFor(() => {
      expect(mapOf(drawn.at(-1)).props).not.toBeNull();
    });
    const meta = mapOf(drawn.at(-1)).props?.meta;
    expect(meta?.styles).toEqual({
      light: 'https://api.example.test/map/style-missing.json',
      dark: 'https://api.example.test/map/style-missing.json',
    });
    expect(meta?.sources).toEqual(STACK_META.sources);
    expect(mapOf(drawn.at(-1)).props?.coverage).toEqual(STACK_COVERAGE);
  });

  it('passes a fixture with any other tile version through unchanged', () => {
    const fixture = ready(exploreFixtures.exploreMap);
    const props = fixture.data.map.props;
    if (props === null) throw new Error('the map fixture has props');
    const real: ExploreViewModel = {
      ...fixture,
      data: {
        ...fixture.data,
        map: { ...fixture.data.map, props: { ...props, meta: STACK_META } },
      },
    };
    const drawn = drawLive(real);
    expect(drawn.every((vm) => vm === real)).toBe(true);
    expect(drawLive(exploreFixtures.exploreLoading).every((vm) => vm.status === 'loading')).toBe(
      true,
    );
    expect(stub.requests).toEqual([]);
  });

  it('draws the map error when the MapMeta request fails', async () => {
    answerWith(apiError(500, 'internal'));
    const drawn = drawLive(exploreFixtures.exploreMap);
    await waitFor(() => {
      expect(mapOf(drawn.at(-1)).status).toBe('error');
    });
    expect(mapOf(drawn.at(-1)).props).toBeNull();
  });
});

/** Draws a value through a reveal wrapper and returns the values the view was given. */
function drawLiveReveal<VM>(
  vm: VM,
  read: (vm: VM) => DistrictRevealViewModel | null,
  write: (vm: VM, reveal: DistrictRevealViewModel) => VM,
): VM[] {
  const drawn: VM[] = [];
  function Probe(props: { vm: VM }): JSX.Element {
    drawn.push(props.vm);
    return <></>;
  }
  const Live = withLiveRevealMap(Probe, read, write);
  renderWithProviders(<Live vm={vm} />);
  return drawn;
}

const LIVE_MAP: DistrictRevealViewModel['map'] = {
  status: 'ready',
  styleUrl: `${STACK_META.styles.light}?v=${STACK_META.tileVersion}`,
  styleUrlDark: `${STACK_META.styles.dark}?v=${STACK_META.tileVersion}`,
  sources: STACK_META.sources,
};

function revealOf(vm: OnboardingLocationViewModel | undefined): DistrictRevealViewModel {
  if (vm?.result?.kind !== 'reveal') throw new Error('the view was not given a reveal');
  return vm.result.reveal;
}

describe('withLiveRevealMap', () => {
  it("draws a live reveal with the stack's styles and sources", async () => {
    const fixture = revealFixtures.revealFourteen;
    expect(fixture.map.styleUrl).toBe(FIXTURE_LIVE_STYLE_URL);
    const drawn = drawLiveReveal(
      fixture,
      (vm) => vm,
      (_vm, reveal) => reveal,
    );
    expect(drawn[0]?.map).toEqual({
      status: 'loading',
      styleUrl: null,
      styleUrlDark: null,
      sources: [],
    });
    await waitFor(() => {
      expect(drawn.at(-1)?.map).toEqual(LIVE_MAP);
    });
    expect(drawn.at(-1)?.map.styleUrl).toMatch(/\?v=t0live000001$/);
    // Nothing but the map changed.
    expect({ ...drawn.at(-1), map: null }).toEqual({ ...fixture, map: null });
  });

  it("writes the live map into the location step's reveal", async () => {
    const fixture = locationFixtures.locationReveal;
    const drawn = drawLiveReveal<OnboardingLocationViewModel>(
      fixture,
      (vm) => (vm.result?.kind === 'reveal' ? vm.result.reveal : null),
      (vm, reveal) => ({ ...vm, result: { kind: 'reveal', reveal } }),
    );
    await waitFor(() => {
      expect(revealOf(drawn.at(-1)).map).toEqual(LIVE_MAP);
    });
    expect({ ...drawn.at(-1), result: null }).toEqual({ ...fixture, result: null });
  });

  it('draws the map error when the MapMeta request fails', async () => {
    answerWith(apiError(500, 'internal'));
    const drawn = drawLiveReveal(
      revealFixtures.revealFourteen,
      (vm) => vm,
      (_vm, reveal) => reveal,
    );
    await waitFor(() => {
      expect(drawn.at(-1)?.map.status).toBe('error');
    });
    expect(drawn.at(-1)?.map.styleUrl).toBeNull();
  });

  it('passes any other value through unchanged', () => {
    const others: OnboardingLocationViewModel[] = [
      locationFixtures.locationIdle,
      locationFixtures.locationNotCovered,
      {
        ...locationFixtures.locationReveal,
        result: { kind: 'reveal', reveal: { ...revealFixtures.revealFourteen, map: LIVE_MAP } },
      },
      {
        ...locationFixtures.locationReveal,
        result: { kind: 'reveal', reveal: revealFixtures.revealMapError },
      },
    ];
    for (const vm of others) {
      const drawn = drawLiveReveal<OnboardingLocationViewModel>(
        vm,
        (each) => (each.result?.kind === 'reveal' ? each.result.reveal : null),
        (each, reveal) => ({ ...each, result: { kind: 'reveal', reveal } }),
      );
      expect(drawn.every((each) => each === vm)).toBe(true);
    }
    expect(stub.requests).toEqual([]);
  });
});
