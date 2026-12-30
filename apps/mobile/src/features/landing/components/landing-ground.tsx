import { landingLights, landingNight } from '@citizenrun/shared/landing';
import { useId } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Circle, Defs, Ellipse, RadialGradient, Stop, Svg } from 'react-native-svg';

import { GradientSurface } from '@/ui/components/gradient-surface';
import { useTheme } from '@/ui/theme';
import { glow } from '@/ui/tokens';

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/** One light, round its middle, by the edge it is measured from. */
function Light({
  which,
  isWide,
  width,
}: {
  which: 'coral' | 'sky';
  isWide: boolean;
  width: number;
}): JSX.Element {
  const isDark = useTheme().name === 'dark';
  const id = useId();
  const { x, y, reach } = landingLights[isWide ? 'wide' : 'tall'][which];
  const side = 2 * reach * width;
  const edge = (y - reach) * width;
  return (
    <View
      style={{
        position: 'absolute',
        left: (x - reach) * width,
        width: side,
        height: side,
        ...(which === 'coral' ? { top: edge } : { bottom: edge }),
      }}
    >
      <Svg width={side} height={side}>
        <Defs>
          <RadialGradient id={id}>
            {landingLights[which].map(([at, strength]) => (
              <Stop
                key={at}
                offset={at}
                stopColor={glow[which].color}
                stopOpacity={strength * (isDark ? landingLights.inDark[which] : 1)}
              />
            ))}
          </RadialGradient>
        </Defs>
        <Circle cx={side / 2} cy={side / 2} r={side / 2} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

function Night(): JSX.Element {
  const id = useId();
  const { x, y, rx, ry, stops, far } = landingNight;
  return (
    <View style={[COVER, { backgroundColor: far }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={id}>
            {stops.map(([color, at]) => (
              <Stop key={at} offset={at} stopColor={color} />
            ))}
          </RadialGradient>
        </Defs>
        <Ellipse cx={x} cy={y} rx={rx} ry={ry} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/** The ground of the first words and of the last, with what stands on it. */
export function LandingGround({
  width,
  height,
  isWide,
  isEnd = false,
  children,
}: {
  width: number;
  /** Where the page knows it: the ground is then whole in its first frame. */
  height?: number;
  /** True on a wide window's stage. */
  isWide: boolean;
  isEnd?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const isDark = useTheme().name === 'dark';
  const hasOwn = isDark || isWide;
  return (
    <GradientSurface
      gradient="hero"
      glows={hasOwn ? [] : ['coral', 'sky']}
      radius={isEnd ? 'heroBlock' : 'hero'}
      drift={false}
      {...(height === undefined ? {} : { expected: { width, height } })}
    >
      {hasOwn ? (
        <View style={[COVER, { overflow: 'hidden' }]} pointerEvents="none" aria-hidden={true}>
          {isDark ? <Night /> : null}
          <Light which="coral" isWide={isWide} width={width} />
          <Light which="sky" isWide={isWide} width={width} />
        </View>
      ) : null}
      {children}
    </GradientSurface>
  );
}
