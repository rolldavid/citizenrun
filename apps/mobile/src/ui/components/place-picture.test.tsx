import { cleanup, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { color, size } from '@/ui/tokens';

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
  variant: 'inset',
  state: 'KS',
  district: { name: 'Fixture House District 41', geometryQuality: 'exact' },
  outline: { svg: 'M0 0L1000 0L1000 1000L0 1000Z', bbox: [-11000000, 4500000, -10700000, 4800000] },
};

async function fillsOf(props: PlacePictureProps): Promise<(string | null)[]> {
  const { container } = renderWithProviders(createElement(PlacePicture, props), { theme: 'light' });
  await waitFor(() => {
    expect(container.querySelector(`path[fill="${color.light.placeTint}"]`)).not.toBeNull();
  });
  return [...container.querySelectorAll('path')].map((path) => path.getAttribute('fill'));
}

const BOTH = ['inset', 'still'] as const;
const { inset, still } = size.placePicture;

describe('PlacePicture', () => {
  it.each(BOTH)('draws the district in its state: %s', async (variant) => {
    expect(await fillsOf({ ...SEAT, variant })).toEqual([
      color.light.placeTint,
      color.light.onTintBlue,
    ]);
  });

  it.each(BOTH)('stands a pin on a district too small to be seen: %s', async (variant) => {
    const fills = await fillsOf({
      ...SEAT,
      variant,
      outline: {
        svg: 'M0 0L1000 0L1000 1000L0 1000Z',
        bbox: [-10640000, 4680000, -10600000, 4720000],
      },
    });
    expect(fills).toEqual([color.light.placeTint, color.light.onHero, color.light.accent]);
  });

  it('is the state alone in the still, and no inset, where the place is not certain', async () => {
    for (const each of [
      { outline: null },
      { state: 'NY' },
      { district: { ...SEAT.district, geometryQuality: 'county_approx' } },
    ] satisfies Partial<PlacePictureProps>[]) {
      expect(await fillsOf({ ...SEAT, ...each, variant: 'still' })).toEqual([
        color.light.placeTint,
      ]);
      cleanup();
      const { container } = renderWithProviders(
        createElement(PlacePicture, { ...SEAT, ...each }),
        {},
      );
      expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
      cleanup();
    }
  });

  it.each([
    ['inset', inset, inset],
    ['still', still.width, still.height],
  ] as const)(
    'is as large with a pin icon as with the shape: %s',
    async (variant, width, height) => {
      // A state the table does not have has no shape to wait for.
      const { container } = renderWithProviders(
        createElement(PlacePicture, { ...SEAT, variant, state: variant === 'still' ? 'ZZ' : 'KS' }),
        {},
      );
      const box = container.querySelector<HTMLElement>('[aria-hidden="true"]');
      expect(box === null ? null : getComputedStyle(box)).toMatchObject({
        width: `${String(width)}px`,
        height: `${String(height)}px`,
      });
      await waitFor(() => {
        expect(box?.querySelector('svg')).not.toBeNull();
      });
    },
  );

  it('is hidden from a screen reader', () => {
    const { container } = renderWithProviders(createElement(PlacePicture, SEAT), {});
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});
