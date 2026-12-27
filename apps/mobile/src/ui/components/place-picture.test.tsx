import { cleanup, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { color } from '@/ui/tokens';

import { PlacePicture } from './place-picture';
import type { PlacePictureProps } from './place-picture';

// The module build is the one that draws real svg elements on the web; it loads no asset here.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the picture of a place loads no asset');
  },
}));

afterEach(cleanup);

/** An invented district in the middle of Kansas. */
const SEAT: PlacePictureProps = {
  state: 'KS',
  district: {
    id: 'fixture-district-1',
    tileId: 1,
    name: 'Fixture House District 41',
    level: 'state',
    geometryQuality: 'exact',
  },
  outline: { svg: 'M0 0L1000 0L1000 1000L0 1000Z', bbox: [-11000000, 4500000, -10700000, 4800000] },
};

async function fillsOf(props: PlacePictureProps): Promise<(string | null)[]> {
  const { container } = renderWithProviders(createElement(PlacePicture, props), { theme: 'light' });
  await waitFor(() => {
    expect(container.querySelector('path')).not.toBeNull();
  });
  return [...container.querySelectorAll('path')].map((path) => path.getAttribute('fill'));
}

describe('PlacePicture', () => {
  it('draws the district in its state', async () => {
    expect(await fillsOf(SEAT)).toEqual([color.light.placeTint, color.light.onTintBlue]);
  });

  it('stands a pin on a district too small to be seen', async () => {
    const fills = await fillsOf({
      ...SEAT,
      outline: {
        svg: 'M0 0L1000 0L1000 1000L0 1000Z',
        bbox: [-10640000, 4680000, -10600000, 4720000],
      },
    });
    expect(fills).toEqual([color.light.placeTint, color.light.tintBlue, color.light.accent]);
  });

  it('keeps the pin icon of the row where the place is not certain', async () => {
    for (const each of [
      { outline: null },
      { state: 'NY' },
      { district: { ...SEAT.district, geometryQuality: 'county_approx' } },
    ] satisfies Partial<PlacePictureProps>[]) {
      expect(await fillsOf({ ...SEAT, ...each })).not.toContain(color.light.placeTint);
      cleanup();
    }
  });

  it('is hidden from a screen reader', () => {
    const { container } = renderWithProviders(createElement(PlacePicture, SEAT), {});
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
