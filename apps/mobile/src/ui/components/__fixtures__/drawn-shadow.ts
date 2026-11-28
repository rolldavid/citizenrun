import { elevationStyle } from '@/ui/elevation';
import type { ElevationStep, NamedShadow } from '@/ui/elevation';
import type { ThemeName } from '@/ui/tokens';

/**
 * For tests: the shadow of an elevation step or a named shadow as the page writes it back, so the
 * shadow a component draws and the token compare. A step with no shadow is the empty string.
 */
export function drawnShadow(theme: ThemeName, which: ElevationStep | NamedShadow): string {
  const { boxShadow } = elevationStyle(theme, which);
  const layers = Array.isArray(boxShadow) ? boxShadow : [];
  const probe = document.createElement('div');
  probe.style.boxShadow = layers
    .map((layer) =>
      typeof layer === 'string'
        ? layer
        : [layer.offsetX, layer.offsetY, layer.blurRadius ?? 0, layer.spreadDistance ?? 0]
            .map((length) => `${String(length)}px`)
            .concat(String(layer.color))
            .join(' '),
    )
    .join(', ');
  return probe.style.boxShadow;
}
