// MAP-selected-pin: the selected place, drawn one size up in place of its pin, in its level's color
// and with the cased ring.
// It has no target of its own: the place stays in the pins' hit layer.
import { OfficeGlyphSvg, illustrationFor } from '@citizenrun/cards';
import type { MapThemeTokens } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { LevelGlyph } from '@/ui/components/level-mark';
import { motion, useFade, useSpringScale } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { mapStyle, size } from '@/ui/tokens';

import type { MapLevelTokens } from '../level-tokens';
import type { MapSelection } from '../office-map.types';

export type PlaceSelection = Extract<MapSelection, { kind: 'place' }>;

export type SelectedPinMarkerProps = {
  selection: PlaceSelection;
  tokens: MapThemeTokens;
  levels: MapLevelTokens;
  /** From useSelectedPinMotion, which the map calls whether or not a place is selected. */
  motionStyle: AnimatedStyle;
};

const CENTRED: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const COVER: ViewStyle = { position: 'absolute', top: 0, left: 0 };

/** The marker's diameter, one size up from the pin it replaces, and that pin's. */
export function selectedPinSizes(bucket: PlaceSelection['sizeBucket']): {
  marker: number;
  replaced: number;
} {
  switch (bucket) {
    case 'medium':
      return { marker: size.pin.large, replaced: size.pin.medium };
    case 'large':
      return { marker: mapStyle.selectedPinLarge, replaced: size.pin.large };
  }
}

/**
 * MO-map: the marker steps up from the replaced pin's size on the standard spring each time another
 * place is selected. Under reduced motion it fades in, with no scale.
 */
export function useSelectedPinMotion(
  selection: PlaceSelection | null,
  reducedMotion: boolean,
): AnimatedStyle {
  const tileId = selection?.tileId ?? null;
  const sizes = selection === null ? null : selectedPinSizes(selection.sizeBucket);
  const spring = useSpringScale(tileId, sizes === null ? 1 : sizes.replaced / sizes.marker);
  // The place the marker has been drawn for, one frame behind the selection, so the fade has an
  // unseen frame to start from.
  const [drawnFor, setDrawnFor] = useState<number | null>(null);
  useEffect(() => {
    if (!reducedMotion) return undefined;
    const frame = requestAnimationFrame(() => {
      setDrawnFor(tileId);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [reducedMotion, tileId]);
  const fade = useFade(tileId !== null && drawnFor === tileId, motion.duration.fade);
  return reducedMotion ? fade : spring;
}

export function SelectedPinMarker({
  selection,
  tokens,
  levels,
  motionStyle,
}: SelectedPinMarkerProps): JSX.Element {
  const { marker } = selectedPinSizes(selection.sizeBucket);
  const dims = tokens.dims;
  // The ring's centre line stands ringGap outside the disc; the casing reaches half its width past it.
  const ringRadius = marker / 2 + dims.ringGap;
  const box = (ringRadius + dims.ringCasing / 2) * 2;
  const centre = box / 2;
  return (
    <Animated.View pointerEvents="none" style={[CENTRED, { width: box, height: box }, motionStyle]}>
      <View style={COVER}>
        <Svg width={box} height={box} viewBox={`0 0 ${String(box)} ${String(box)}`}>
          <Circle
            cx={centre}
            cy={centre}
            r={ringRadius}
            fill="none"
            stroke={tokens.lineCasing}
            strokeWidth={dims.ringCasing}
          />
          <Circle
            cx={centre}
            cy={centre}
            r={ringRadius}
            fill="none"
            stroke={tokens.pulse}
            strokeWidth={dims.ringLine}
          />
          {/* The keyline is drawn outside the disc, as the pins' layer draws it. */}
          <Circle
            cx={centre}
            cy={centre}
            r={marker / 2 + dims.pinKeyline / 2}
            fill="none"
            stroke={levels.pinKeyline}
            strokeWidth={dims.pinKeyline}
          />
          <Circle cx={centre} cy={centre} r={marker / 2} fill={levels.color[selection.level]} />
        </Svg>
      </View>
      {/* In a view of its own: on the web a bare drawing paints under the positioned disc before it. */}
      <View>
        {selection.glyphType === null ? (
          <LevelGlyph
            level={selection.level}
            px={marker * tokens.pin.glyphShare}
            color={levels.pinGlyph}
          />
        ) : (
          <OfficeGlyphSvg
            id={illustrationFor(selection.glyphType)}
            size={marker * tokens.pin.glyphShare}
            fill={levels.pinGlyph}
          />
        )}
      </View>
    </Animated.View>
  );
}
