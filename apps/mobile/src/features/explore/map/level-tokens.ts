// The level colors of the map, per theme: the only place the map's layers read them from the
// token module. Pure.
import { color, fixed, level } from '@/ui/tokens';
import type { ThemeName } from '@/ui/tokens';

import { LEVEL_ORDER } from './layer-ids';
import type { MapLevel } from './layer-ids';

export type MapLevelTokens = {
  /** The line, the name, the pin's disc. */
  color: Readonly<Record<MapLevel, string>>;
  /** The fill of the chosen level's districts. */
  fill: Readonly<Record<MapLevel, string>>;
  /** The fill under a pointer and of the selected district. */
  fillStrong: Readonly<Record<MapLevel, string>>;
  /** The glyph on a pin: white on the light theme's deep discs, ink on the dark theme's bright ones. */
  pinGlyph: string;
  /** The ring around a pin. */
  pinKeyline: string;
};

function pick(read: (id: MapLevel) => string): Readonly<Record<MapLevel, string>> {
  const out: Partial<Record<MapLevel, string>> = {};
  for (const id of LEVEL_ORDER) out[id] = read(id);
  return Object.freeze(out as Record<MapLevel, string>); // the loop wrote every id of LEVEL_ORDER
}

export function mapLevelTokens(theme: ThemeName): MapLevelTokens {
  const dark = theme === 'dark';
  return Object.freeze({
    color: pick((id) => (dark ? level[id].dark : level[id].light)),
    fill: pick((id) => (dark ? level[id].fillDark : level[id].fillLight)),
    fillStrong: pick((id) => (dark ? level[id].fillStrongDark : level[id].fillStrongLight)),
    pinGlyph: dark ? fixed.ink : fixed.white,
    pinKeyline: color[theme].surface,
  });
}
