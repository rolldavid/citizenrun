import { TOKENS_REFERENCE } from '@citizenrun/shared/testing';
import type { ViewStyle } from 'react-native';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import source from './elevation.ts?raw';
import * as elevationModule from './elevation';
import type { ElevationStep, NamedShadow } from './elevation';
import { elevation, shadow } from './tokens';
import type { ShadowName, ThemeName } from './tokens';

const { elevationStyle, useElevation } = elevationModule;

// The theme module draws the app's ground and does not load outside a page. The helper reads one
// thing from it, the name of the current theme, which this stand-in gives.
const current = vi.hoisted((): { name: 'light' | 'dark' } => ({ name: 'light' }));
vi.mock('./theme', () => ({ useTheme: () => ({ name: current.name }) }));

const THEMES = ['light', 'dark'] as const satisfies readonly ThemeName[];
const STEPS = ['flat', 'raised', 'card', 'overlay'] as const satisfies readonly ElevationStep[];
const NAMED = ['brand', 'run', 'featured'] as const satisfies readonly NamedShadow[];

/** The shadow each step names (DS-elevation). */
const STEP_SHADOW: Readonly<Record<ElevationStep, ShadowName>> = {
  flat: 'none',
  raised: 'row',
  card: 'card',
  overlay: 'overlay',
};

/** The layers of a style as the token writes them: x, y, blur, spread, color. */
function layersOf(style: ViewStyle): unknown[] {
  const { boxShadow } = style;
  if (boxShadow === undefined) return [];
  if (typeof boxShadow === 'string') throw new Error('the helper writes layers, not a string');
  return boxShadow.map((layer) => [
    layer.offsetX,
    layer.offsetY,
    layer.blurRadius,
    layer.spreadDistance,
    layer.color,
  ]);
}

/** What the hook answers for each step and named shadow, in the theme the stand-in names. */
function useEveryElevation(): Readonly<Record<ElevationStep | NamedShadow, ViewStyle>> {
  return {
    flat: useElevation('flat'),
    raised: useElevation('raised'),
    card: useElevation('card'),
    overlay: useElevation('overlay'),
    brand: useElevation('brand'),
    run: useElevation('run'),
    featured: useElevation('featured'),
  };
}

describe('the elevation helper', () => {
  it('each step gives the shadow it names, layer by layer, in each theme', () => {
    expect(Object.keys(elevation)).toEqual([...STEPS]);
    expect(elevation).toEqual(STEP_SHADOW);
    for (const theme of THEMES) {
      for (const step of STEPS) {
        const name = STEP_SHADOW[step];
        const style = elevationStyle(theme, step);
        expect(layersOf(style), `${theme} ${step}`).toEqual(shadow[theme][name]);
        expect(layersOf(style), `${theme} ${step}`).toEqual(TOKENS_REFERENCE.shadow[theme][name]);
      }
    }
  });

  it('each named shadow gives its own token, in each theme', () => {
    for (const theme of THEMES) {
      for (const name of NAMED) {
        const style = elevationStyle(theme, name);
        expect(layersOf(style), `${theme} ${name}`).toEqual(shadow[theme][name]);
        expect(layersOf(style), `${theme} ${name}`).toEqual(TOKENS_REFERENCE.shadow[theme][name]);
        expect(layersOf(style), `${theme} ${name}`).toHaveLength(1);
      }
    }
  });

  it('writes the token values', () => {
    // Read from the style itself, not through the tokens: the light card and the dark overlay.
    expect(elevationStyle('light', 'card')).toEqual({
      boxShadow: [
        { offsetX: 0, offsetY: 1, blurRadius: 2, spreadDistance: 0, color: 'rgba(17,20,51,0.05)' },
        {
          offsetX: 0,
          offsetY: 14,
          blurRadius: 30,
          spreadDistance: -14,
          color: 'rgba(39,71,245,0.28)',
        },
      ],
    });
    expect(elevationStyle('dark', 'overlay')).toEqual({
      boxShadow: [
        { offsetX: 0, offsetY: 24, blurRadius: 48, spreadDistance: -16, color: 'rgba(0,0,0,0.85)' },
      ],
    });
    expect(elevationStyle('light', 'run')).toEqual({
      boxShadow: [
        {
          offsetX: 0,
          offsetY: 14,
          blurRadius: 26,
          spreadDistance: -12,
          color: 'rgba(217,45,58,0.60)',
        },
      ],
    });
    // A lifted step differs between the themes; Run's light does not.
    expect(elevationStyle('light', 'raised')).not.toEqual(elevationStyle('dark', 'raised'));
    expect(elevationStyle('light', 'run')).toEqual(elevationStyle('dark', 'run'));
  });

  it('the hook gives the answer of the current theme', () => {
    current.name = 'light';
    const light = useEveryElevation();
    current.name = 'dark';
    const dark = useEveryElevation();
    current.name = 'light';
    for (const which of [...STEPS, ...NAMED]) {
      expect(light[which], `light ${which}`).toEqual(elevationStyle('light', which));
      expect(dark[which], `dark ${which}`).toEqual(elevationStyle('dark', which));
    }
  });

  it('flat is no shadow', () => {
    for (const theme of THEMES) {
      expect(elevationStyle(theme, 'flat')).toEqual({});
      expect('boxShadow' in elevationStyle(theme, 'flat')).toBe(false);
    }
  });

  it('takes the four steps and the three named shadows, and nothing else', () => {
    type Which = Parameters<typeof elevationStyle>[1];
    expectTypeOf<Which>().toEqualTypeOf<
      'flat' | 'raised' | 'card' | 'overlay' | 'brand' | 'run' | 'featured'
    >();
    expectTypeOf<Parameters<typeof useElevation>[0]>().toEqualTypeOf<Which>();
    // The shadow names a step resolves to are not themselves accepted.
    expectTypeOf<'none'>().not.toExtend<Which>();
    expectTypeOf<'row'>().not.toExtend<Which>();
    expectTypeOf<Parameters<typeof elevationStyle>[0]>().toEqualTypeOf<ThemeName>();
  });

  it('states no layer of its own', () => {
    const code = source
      .split('\n')
      .filter((line: string) => !/^\s*(\/\/|\/\*\*|\*)/.test(line))
      .join('\n');
    expect(code).not.toMatch(/rgba?\(|#[0-9A-Fa-f]{3,8}\b/);
    // The only number in the code is the zero an empty token is counted against.
    expect(code.match(/\b\d+(\.\d+)?\b/g)).toEqual(['0']);
  });
});
