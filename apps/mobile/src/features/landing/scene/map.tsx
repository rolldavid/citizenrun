import { landingScene } from '@citizenrun/shared/landing';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { Circle, Defs, G, Mask, Path, RadialGradient, Stop, Svg } from 'react-native-svg';

import { useTheme } from '@/ui/theme';
import { fixed } from '@/ui/tokens';

import { COUNTRY } from './layout';
import { COUNTRY_POINTS, HOME_LINES } from './map-data';
import { seenAt } from './quiet';
import type { Quiet } from './quiet';

/** Half the box of the country's drawing, in kilometres round home, so that it turns about its own middle. */
const HALF = { width: 3340, height: 1715 } as const;
/** Points for each kilometre the country is drawn at once; the camera scales the drawing as a whole. */
export const COUNTRY_SCALE = 1 / 6;
const COUNTRY_BOX = `${String(COUNTRY.homeX - HALF.width)} ${String(-COUNTRY.homeY - HALF.height)} ${String(2 * HALF.width)} ${String(2 * HALF.height)}`;
export const COUNTRY_SIZE = {
  width: 2 * HALF.width * COUNTRY_SCALE,
  height: 2 * HALF.height * COUNTRY_SCALE,
} as const;
const POINT = 19;

/** How far the lines round home reach, in kilometres. */
const REACH = 150;
export const HOME_SIZE = landingScene.map.drawn;
export const HOME_SCALE = HOME_SIZE / (2 * REACH);
const HOME_BOX = `${String(-REACH)} ${String(-REACH)} ${String(2 * REACH)} ${String(2 * REACH)}`;
const DISTRICT = 'M-15-9L-9-15 1-14 7-17 15-11 14-2 18 6 9 10 3 16-8 13-12 5-19 2z';
/** Where the lines begin to fade into the ground. */
const FADE_FROM = 0.45;
const WHOLE = 1;
const LINE = { place: 0.4, seat: 2.3, district: 0.7 } as const;
const INK = { sky: 0.8, ground: 0.9, place: 0.34, seat: 0.8, district: 0.17 } as const;

/** The points of the country, up to where they are seen whole and in steps under that. */
const STEPS = 8;
const pointAt = (x: number, y: number): string => `M${String(x)} ${String(-y)}h1`;
const PLACES = COUNTRY_POINTS.split(' ').map((pair): [number, number] => {
  const [x, y] = pair.split(',').map(Number);
  return [x ?? 0, y ?? 0];
});
const COUNTRY_PATHS = [PLACES.map(([x, y]) => pointAt(x, y)).join('')];

/** The same points as paths, the first of those seen whole and each after it fainter. */
function pathsRound(quiet: Quiet): string[] {
  const steps = Array.from({ length: STEPS }, (): string[] => []);
  for (const [x, y] of PLACES) {
    // Past the last step nothing is seen, and the point is left out.
    steps[STEPS - Math.round(seenAt(quiet, x, y) * STEPS)]?.push(pointAt(x, y));
  }
  return steps.map((points) => points.join(''));
}

const HOME_PATH = HOME_LINES.map((line) => {
  let x = 0;
  let y = 0;
  const points = line.split(' ').map((pair) => {
    const [byX, byY] = pair.split(',').map(Number);
    x += byX ?? 0;
    y += byY ?? 0;
    return `${x.toFixed(1)} ${(-y).toFixed(1)}`;
  });
  return `M${points.join('L')}`;
}).join('');

/** Sixty seats scattered round home, the same ones each time. */
const SEAT_PATH = Array.from({ length: 60 }, (_, index) => {
  const share = (seed: number): number => {
    const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return value - Math.floor(value);
  };
  const turn = share(index) * 2 * Math.PI;
  const far = 26 + 118 * Math.sqrt(share(index + 99));
  return `M${(Math.cos(turn) * far).toFixed(1)} ${(Math.sin(turn) * far).toFixed(1)}h.1`;
}).join('');

/**
 * The country as points: in white on the hero's ground, in the brand's blue on the page. In the quiet
 * place, in kilometres on the map, they fade to nothing.
 */
export function CountryMap({
  onHero,
  quiet = null,
}: {
  onHero: boolean;
  quiet?: Quiet | null;
}): JSX.Element {
  const theme = useTheme();
  const paths = useMemo(() => (quiet === null ? COUNTRY_PATHS : pathsRound(quiet)), [quiet]);
  return (
    <Svg {...COUNTRY_SIZE} viewBox={COUNTRY_BOX}>
      {paths.map((path, step) => (
        <Path
          key={step}
          d={path}
          fill="none"
          stroke={onHero ? fixed.white : theme.color.brand}
          strokeOpacity={(onHero ? INK.sky : INK.ground) * (1 - step / STEPS)}
          strokeWidth={POINT}
          strokeLinecap="round"
        />
      ))}
    </Svg>
  );
}

/** The places round one office, with its own district filled. */
export function HomeMap(): JSX.Element {
  const { brand } = useTheme().color;
  return (
    <Svg width={HOME_SIZE} height={HOME_SIZE} viewBox={HOME_BOX}>
      <Defs>
        <RadialGradient id="landing-home-fade" cx="50%" cy="50%" r="50%">
          <Stop offset={FADE_FROM} stopColor={fixed.white} />
          <Stop offset={WHOLE} stopColor={fixed.white} stopOpacity={0} />
        </RadialGradient>
        <Mask id="landing-home-mask">
          <Circle cx={0} cy={0} r={REACH} fill="url(#landing-home-fade)" />
        </Mask>
      </Defs>
      <G mask="url(#landing-home-mask)" fill="none" stroke={brand}>
        <Path d={HOME_PATH} strokeWidth={LINE.place} strokeOpacity={INK.place} />
        <Path
          d={SEAT_PATH}
          strokeWidth={LINE.seat}
          strokeOpacity={INK.seat}
          strokeLinecap="round"
        />
      </G>
      <Path
        d={DISTRICT}
        fill={brand}
        fillOpacity={INK.district}
        stroke={brand}
        strokeWidth={LINE.district}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const PIN = landingScene.pin;
const PIN_BOX = `0 0 ${String(PIN.width)} ${String(PIN.height)}`;
const PIN_SHAPE = 'M22 52C16 43 3 34 3 21a19 19 0 0 1 38 0c0 13-13 22-19 31z';

/** The office's place on the map. */
export function Pin(): JSX.Element {
  const theme = useTheme();
  return (
    <Svg width={PIN.width} height={PIN.height} viewBox={PIN_BOX}>
      <Path d={PIN_SHAPE} fill={theme.color.brand} stroke={theme.color.surface} strokeWidth={3} />
      <Circle cx={22} cy={21} r={7} fill={theme.color.surface} />
    </Svg>
  );
}

/** Holds a drawing that stands still at a scale, with its own middle at a point. */
export function StillAt({
  x,
  y,
  scale,
  side,
  children,
}: {
  x: number;
  y: number;
  scale: number;
  side: { width: number; height: number };
  children: JSX.Element;
}): JSX.Element {
  return (
    <View
      style={{
        position: 'absolute',
        left: x - side.width / 2,
        top: y - side.height / 2,
        width: side.width,
        height: side.height,
        transform: [{ scale }],
      }}
    >
      {children}
    </View>
  );
}
