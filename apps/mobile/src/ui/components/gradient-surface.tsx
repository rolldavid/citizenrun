import { useEffect, useId, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { Dimensions, View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop, Svg } from 'react-native-svg';

import {
  ambientTouch,
  useDrift,
  useGlowFloat,
  useReducedMotion,
  useScreenFocused,
} from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { glow, radius, size } from '@/ui/tokens';
import type { GlowToken, LinearGradientToken } from '@/ui/tokens';

import { OnGradientSurface } from './pressable';

export type GradientSurfaceProps = {
  /** The gradient's token name; the surface never takes a stop. */
  gradient: 'hero' | 'featured';
  /** The glows laid on it: coral near the top right, and sky near the bottom left of a hero. */
  glows: readonly ('coral' | 'sky')[];
  /**
   * 'hero' rounds the two lower corners at radius.hero, 'heroBlock' all four; 'card' rounds all four
   * at radius.card.
   */
  radius: 'hero' | 'heroBlock' | 'card';
  /** Default true: the gradient drifts and the glows float (MO-drift). */
  drift?: boolean;
  /** The size it is going to have, where the page knows it: it is then painted from its first frame. */
  expected?: { width: number; height: number };
  /** Default false. True: it takes the height its column has to spare. */
  grows?: boolean;
  testID?: string;
  children: ReactNode;
};

type Box = { width: number; height: number };

/** The degrees of half a turn: an angle in degrees to one in radians. */
const HALF_TURN = 180;

/** How often a surface that moves looks whether it is still on the screen. */
const ON_SCREEN_CHECK_MS = 500;

/** The widest a block's glows are measured by: the column of a phone and a little more. */
const BLOCK_GLOW_WIDEST = size.authPanel;

const SURFACE: ViewStyle = { overflow: 'hidden' };
const GROWS: ViewStyle = { flexGrow: 1 };

const DRAWING: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  pointerEvents: 'none',
};

const CORNERS: Readonly<Record<GradientSurfaceProps['radius'], ViewStyle>> = {
  hero: { borderBottomLeftRadius: radius.hero, borderBottomRightRadius: radius.hero },
  heroBlock: { borderRadius: radius.hero },
  card: { borderRadius: radius.card },
};

/**
 * The two ends of a linear gradient across a box, as the web draws one at the token's angle: the
 * line runs through the middle of the box, as long as the box is deep along it.
 */
function gradientLine(
  token: LinearGradientToken,
  box: Box,
): { x1: number; y1: number; x2: number; y2: number } {
  const turn = (token.angle * Math.PI) / HALF_TURN;
  const alongX = Math.sin(turn);
  const alongY = -Math.cos(turn);
  const half = (Math.abs(box.width * alongX) + Math.abs(box.height * alongY)) / 2;
  const middleX = box.width / 2;
  const middleY = box.height / 2;
  return {
    x1: middleX - alongX * half,
    y1: middleY - alongY * half,
    x2: middleX + alongX * half,
    y2: middleY + alongY * half,
  };
}

/**
 * Where a glow's centre stands in the box and how far it reaches: all shares of one width, the box's
 * own, or on a block of a wide page the widest a glow is measured by, so it stays in its corner.
 */
function glowPlace(
  token: GlowToken,
  box: Box,
  share: number,
): { x: number; y: number; reach: number } {
  const [inX, inY] = token.centre;
  const fromRight = token.corner === 'top-right';
  return {
    x: fromRight ? box.width - inX * share : inX * share,
    y: fromRight ? inY * share : box.height - inY * share,
    reach: token.radius * share,
  };
}

/**
 * True while any part of the view stands inside the window. A view the screen has scrolled away, or
 * one the web has stopped drawing, is not. A view on a screen that another screen covers on a phone
 * still stands inside the window: the caller knows that from the screen's focus, and does not watch.
 * It looks only while `watching`.
 */
function useOnScreen(target: RefObject<ViewInstance | null>, watching: boolean): boolean {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!watching) return undefined;
    let live = true;
    const look = (): void => {
      target.current?.measureInWindow((x, y, width, height) => {
        if (!live) return;
        const frame = Dimensions.get('window');
        setOnScreen(
          width > 0 &&
            height > 0 &&
            x < frame.width &&
            x + width > 0 &&
            y < frame.height &&
            y + height > 0,
        );
      });
    };
    look();
    const timer = setInterval(look, ON_SCREEN_CHECK_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [target, watching]);
  return watching && onScreen;
}

/** One glow: a round fade from the token's peak at its centre to nothing at its fade point. */
function GlowLayer(props: {
  token: GlowToken;
  id: string;
  box: Box;
  /** The width the glow's token is a share of. */
  share: number;
  float: AnimatedStyle;
}): JSX.Element {
  const { token, id, box, share, float } = props;
  const { x, y, reach } = glowPlace(token, box, share);
  const side = reach * 2;
  const place: ViewStyle = {
    position: 'absolute',
    left: x - reach,
    top: y - reach,
    width: side,
    height: side,
  };
  return (
    <Animated.View style={[place, float]}>
      <Svg width={side} height={side}>
        <Defs>
          <RadialGradient id={id} gradientUnits="userSpaceOnUse" cx={reach} cy={reach} r={reach}>
            <Stop offset={0} stopColor={token.color} stopOpacity={token.peak} />
            <Stop offset={token.fadeAt} stopColor={token.color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={reach} cy={reach} r={reach} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

/**
 * C-GradientSurface: the one view that paints a gradient surface, the ground of a hero and of the
 * featured card. The gradient is drawn larger than the box, at the token's size, so it can drift,
 * and each glow is a round fade at its token's place; both are clipped to the surface's corners and
 * hidden from a screen reader. With `drift` the gradient moves from one end to the other and back
 * and the glows float (MO-drift) while the surface is on the screen and its screen is the one in
 * front; under reduced motion they stand at their first frame.
 */
export function GradientSurface({
  gradient,
  glows,
  radius: corners,
  drift = true,
  expected,
  grows = false,
  testID,
  children,
}: GradientSurfaceProps): JSX.Element {
  const theme = useTheme();
  const token = theme.gradient[gradient];
  const reduced = useReducedMotion();
  const focused = useScreenFocused();
  const id = useId().replace(/[^A-Za-z0-9]/g, '');
  const root = useRef<ViewInstance>(null);
  // What the drift and the two floats share: together they are one of the surfaces that move.
  const [surface] = useState<object>(() => ({}));
  const [box, setBox] = useState<Box | null>(expected ?? null);
  const share =
    box === null ? 0 : corners === 'heroBlock' ? Math.min(box.width, BLOCK_GLOW_WIDEST) : box.width;
  const hasCoral = glows.includes('coral');
  const hasSky = glows.includes('sky');

  if (__DEV__ && hasSky && gradient !== 'hero') {
    throw new Error('The sky glow belongs to a hero.');
  }

  // A surface on a covered screen stops, and gives its place among those that move to another.
  const moves = useOnScreen(root, drift && !reduced && focused && box !== null);
  // The gradient is left-aligned and travels until its right end meets the box's.
  const overhang = box === null ? 0 : (token.size - 1) * box.width;
  const drifting = useDrift(moves, { x: -overhang, y: 0 }, surface);
  const coralFloat = useGlowFloat(moves && hasCoral, false, surface);
  const skyFloat = useGlowFloat(moves && hasSky, true, surface);

  const onLayout = (event: LayoutChangeEvent): void => {
    const { width, height } = event.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setBox((known) =>
      known !== null && known.width === width && known.height === height
        ? known
        : { width, height },
    );
  };

  // Until the box is measured the surface is the color the gradient starts from.
  const first = token.stops[0];
  const ground: ViewStyle = first === undefined ? {} : { backgroundColor: first[0] };
  const painted: Box | null =
    box === null ? null : { width: box.width * token.size, height: box.height * token.size };
  const line = painted === null ? null : gradientLine(token, painted);
  const linearId = `gradient-${id}`;

  return (
    <View
      ref={root}
      testID={testID}
      onLayout={onLayout}
      style={[SURFACE, CORNERS[corners], ground, grows ? GROWS : null]}
      {...ambientTouch}
    >
      <View
        style={DRAWING}
        aria-hidden={true}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden={true}
      >
        {box === null || painted === null || line === null ? null : (
          <>
            <Animated.View
              style={[
                {
                  position: 'absolute',
                  left: 0,
                  top: (box.height - painted.height) / 2,
                  width: painted.width,
                  height: painted.height,
                },
                drifting,
              ]}
            >
              <Svg width={painted.width} height={painted.height}>
                <Defs>
                  <LinearGradient id={linearId} gradientUnits="userSpaceOnUse" {...line}>
                    {token.stops.map(([stopColor, offset]) => (
                      <Stop key={offset} offset={offset} stopColor={stopColor} />
                    ))}
                  </LinearGradient>
                </Defs>
                <Rect width={painted.width} height={painted.height} fill={`url(#${linearId})`} />
              </Svg>
            </Animated.View>
            {hasCoral ? (
              <GlowLayer
                token={glow.coral}
                id={`coral-${id}`}
                box={box}
                share={share}
                float={coralFloat}
              />
            ) : null}
            {hasSky ? (
              <GlowLayer
                token={glow.sky}
                id={`sky-${id}`}
                box={box}
                share={share}
                float={skyFloat}
              />
            ) : null}
          </>
        )}
      </View>
      <OnGradientSurface>{children}</OnGradientSurface>
    </View>
  );
}
