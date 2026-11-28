// The elevation helper (DS-elevation): the one place a shadow becomes a style. It states no value
// of its own; every layer is a token.
import type { BoxShadowValue, ViewStyle } from 'react-native';

import { useTheme } from './theme';
import { elevation, shadow } from './tokens';
import type { ElevationStep, ShadowLayer, ShadowName, ThemeName } from './tokens';

export type { ElevationStep } from './tokens';

/** A component's own colored shadow. Each belongs to one component and is used by nothing else. */
export type NamedShadow = 'brand' | 'run' | 'featured';

function isStep(which: ElevationStep | NamedShadow): which is ElevationStep {
  return Object.hasOwn(elevation, which);
}

function shadowNameOf(which: ElevationStep | NamedShadow): ShadowName {
  return isStep(which) ? elevation[which] : which;
}

function boxShadowOf([
  offsetX,
  offsetY,
  blurRadius,
  spreadDistance,
  color,
]: ShadowLayer): BoxShadowValue {
  return { offsetX, offsetY, blurRadius, spreadDistance, color };
}

/**
 * Pure; the same answer for a theme, for tests and the gallery. A step resolves through
 * `elevation` to the theme's shadow of that name, and each layer of the token becomes one entry of
 * `boxShadow`, which both phones and the web take. A step with no layers (`flat`) is no shadow.
 */
export function elevationStyle(theme: ThemeName, which: ElevationStep | NamedShadow): ViewStyle {
  const layers = shadow[theme][shadowNameOf(which)];
  return layers.length === 0 ? {} : { boxShadow: layers.map(boxShadowOf) };
}

/** The style for an elevation step or a component's own colored shadow, in the current theme. */
export function useElevation(which: ElevationStep | NamedShadow): ViewStyle {
  return elevationStyle(useTheme().name, which);
}
