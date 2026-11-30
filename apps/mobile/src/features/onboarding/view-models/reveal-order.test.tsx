import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useDistrictReveal } from '@/features/explore';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_DISTRICTS,
  fixtureLocationResult,
} from './__fixtures__/reveal-districts';
import { buildDistrictReveal } from './reveal.build';

// The explore feature's index also exports its screens. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web;
// nothing here draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const noop = (): void => undefined;

describe('the reveal rows', () => {
  it("the row order is the reveal's order", () => {
    const unmapped = {
      ...FIXTURE_REVEAL_DISTRICTS[0],
      district: {
        id: '01890000-0000-7000-8000-000000000399',
        tileId: 399,
        name: 'Fixture Unmapped Ward',
        level: 'local',
        geometryQuality: 'exact',
      },
      approximate: false,
      outline: null,
      labelPoint: null,
    } as const;
    const reveal = buildDistrictReveal(
      fixtureLocationResult(
        [unmapped, ...FIXTURE_REVEAL_DISTRICTS, ...FIXTURE_REVEAL_APPROXIMATE].reverse(),
        38,
        'exact',
      ),
      { status: 'loading', data: null },
      noop,
    );
    const { result } = renderHook(() => useDistrictReveal(reveal.districts, false, true));
    expect(result.current.order).toHaveLength(reveal.districts.length);
    expect(result.current.order.map((district) => district.name)).toEqual(
      reveal.rows.slice(0, reveal.districts.length).map((row) => row.name),
    );
    expect(reveal.rows.at(-1)?.name).toBe('Fixture Unmapped Ward');
  });
});
