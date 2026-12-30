// The scene of a wide window: a map of light behind everything, and one object that goes through the
// steps over it (D-1184). It only moves and fades, and the page's own words scroll over it.
import { landingWide } from '@citizenrun/shared/landing';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { Defs, Ellipse, RadialGradient, Stop, Svg } from 'react-native-svg';

import { lights } from '@/platform/lights';
import type { LightMap } from '@/platform/lights';
import { Text } from '@/ui/components/text';
import { useWorkletStyle } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { LandingGround } from '../../components/landing-ground';
import type { Stage } from '../../components/stage';
import type { LandingOpen } from '../../view-models/landing.types';
import { HeroOffice } from '../hero-picture';
import type { HeroOfficeProps } from '../hero-picture';
import { COUNTRY_POINTS, HOME_LINES } from '../map-data';
import { Pin } from '../map';
import { ASPECT } from '../layout';
import type { Wake } from '../tall-scene';

import { DRAWN, HOME, wideFrameOf } from './frame';
import type { Part, WideFrame } from './frame';
import {
  ChatsList,
  IssuePicture,
  ListTitle,
  NewsLine,
  Sky,
  TileTop,
  TileWords,
  WideArt,
  WideMark,
  WideName,
  WideOfficePage,
  WideOfficeRow,
  WidePersonPage,
  WidePersonRow,
  WidePlate,
  WideRoom,
} from './pictures';
import type { WidePlan } from './plan';
import { STATE_LINES } from './state-lines';
import { goOnWide, standWide } from './story';
import type { Pointer, WideStory } from './story';
import { PersonRow } from '../objects';

export type WideFrameValue = SharedValue<WideFrame | null>;

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const HIDES_OVER: ViewStyle = { overflow: 'hidden' };
const LAYER: ViewStyle = { position: 'absolute', left: 0, top: 0, transformOrigin: 'top left' };
const UNSEEN: ViewStyle = { opacity: 0 };
/** The longest step the story takes at once: a tab that was away does not jump. */
const LONGEST = 0.05;
/** Seconds without a change after which the clock stops until the next scroll. */
const QUIET = 0.4;
/** Frames after which the first picture of the scene is on the screen. */
const PAINTED = 3;
const INNER = 0;
const OUTER = 1;
const EYE = 1400;
const GLOW = { width: 1100, height: 620, peak: 0.2 } as const;
/** The light of the points over the hero's ground and over the page, as shares of red, green and blue. */
const INKS = {
  light: { onSky: [0.93, 0.96, 1], onPage: [0.153, 0.278, 0.96] },
  dark: { onSky: [0.8, 0.88, 1], onPage: [0.52, 0.6, 1] },
} as const;
const DISTRICT = [
  [-15, 9],
  [-9, 15],
  [1, 14],
  [7, 17],
  [15, 11],
  [14, 2],
  [18, -6],
  [9, -10],
  [3, -16],
  [-8, -13],
  [-12, -5],
  [-19, -2],
] as const;

function styleOf(part: Part | undefined): ViewStyle {
  'worklet';
  if (part === undefined || part.o === 0) return UNSEEN;
  const moved = [
    { translateX: part.x },
    { translateY: part.y },
    { scaleX: part.sx },
    { scaleY: part.sy },
  ];
  return {
    opacity: part.o,
    transform:
      part.turnX === undefined
        ? moved
        : [
            ...moved,
            { perspective: EYE },
            { rotateY: `${String(part.turnY ?? 0)}deg` },
            { rotateX: `${String(part.turnX)}deg` },
          ],
  };
}

/** A part of the frame, by its name: placed from the stage's corner, or moved in its own place. */
export function WidePart({
  frame,
  id,
  style,
  inPlace = false,
  children,
}: {
  frame: WideFrameValue;
  id: string;
  style?: ViewStyle;
  inPlace?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const drawn = useWorkletStyle(() => {
    'worklet';
    return styleOf(frame.get()?.parts[id]);
  }, [frame, id]);
  return <Animated.View style={[inPlace ? null : LAYER, style, drawn]}>{children}</Animated.View>;
}

/** A page that its own lower edge uncovers: the frame hides what stands over it. */
function UncoveredPart({
  frame,
  id,
  width,
  height,
  children,
}: {
  frame: WideFrameValue;
  id: string;
  width: number;
  height: number;
  children: ReactNode;
}): JSX.Element {
  const box = { width, height };
  return (
    <WidePart frame={frame} id={id} style={{ ...box, ...HIDES_OVER, borderRadius: radius.card }}>
      <WidePart frame={frame} id={`${id}In`} style={box}>
        {children}
      </WidePart>
    </WidePart>
  );
}

/** The ground of the hero or of the end; it goes with the scroll. */
function Ground({
  frame,
  which,
  stage,
}: {
  frame: WideFrameValue;
  which: 'heroUp' | 'endUp';
  stage: Stage;
}): JSX.Element {
  const { height } = stage;
  const drawn = useWorkletStyle(() => {
    'worklet';
    const up = frame.get()?.[which] ?? 0;
    return { opacity: Math.abs(up) < height ? 1 : 0, transform: [{ translateY: -up }] };
  }, [frame, which, height]);
  return (
    <Animated.View style={[COVER, drawn]}>
      <LandingGround isWide width={stage.width} height={height} isEnd={which === 'endUp'}>
        <View style={{ height }} />
      </LandingGround>
    </Animated.View>
  );
}

function Glow(): JSX.Element {
  const { brand } = useTheme().color;
  const { width, height, peak } = GLOW;
  return (
    <View style={{ marginLeft: -width / 2, marginTop: -height / 2 }}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="landing-glow">
            <Stop offset={INNER} stopColor={brand} stopOpacity={peak} />
            <Stop offset={OUTER} stopColor={brand} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse
          cx={width / 2}
          cy={height / 2}
          rx={width / 2}
          ry={height / 2}
          fill="url(#landing-glow)"
        />
      </Svg>
    </View>
  );
}

export type WideSceneProps = {
  plan: WidePlan;
  stage: Stage;
  open: LandingOpen;
  /** How far the page is scrolled, in points. */
  offset: SharedValue<number>;
  frame: WideFrameValue;
  rest: Wake;
  pointerRef: RefObject<Pointer>;
  office: HeroOfficeProps['office'];
  /** Told once the scene is painted, and when it goes: until then something else stands over it. */
  onShown: (isShown: boolean) => void;
  /** Told when this browser cannot draw the map of light, or stops being able to. */
  onLost: () => void;
};

/** The whole scene behind the page: a picture, hidden from readers, that takes no press. */
export function WideScene({
  plan,
  stage,
  open,
  offset,
  frame,
  rest,
  pointerRef,
  office,
  onLost,
  onShown,
}: WideSceneProps): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const host = useRef<ViewInstance>(null);
  const mapRef = useRef<LightMap | null>(null);
  const story = useRef<WideStory | null>(null);
  const typingRef = useRef<(letters: number) => void>(() => undefined);
  const letters = Array.from(t('example.up')).length;
  const { resting, wakeRef } = rest;

  const show = useCallback((): void => {
    if (story.current === null) return;
    const next = wideFrameOf(plan, story.current, stage, letters);
    frame.set(next);
    typingRef.current(next.typed);
    mapRef.current?.draw({ ...next.map, ...INKS[theme.name], isDark: theme.name === 'dark' });
  }, [plan, stage, letters, frame, theme.name]);

  // The map of light is there before the scene is seen, and is let go with it.
  useLayoutEffect(() => {
    const map =
      host.current === null
        ? null
        : lights.open(
            host.current,
            {
              home: HOME,
              points: COUNTRY_POINTS,
              states: STATE_LINES,
              near: HOME_LINES,
              district: DISTRICT,
            },
            onLost,
          );
    mapRef.current = map;
    if (map === null) onLost();
    return () => {
      map?.close();
      mapRef.current = null;
    };
  }, [onLost]);

  useLayoutEffect(() => {
    mapRef.current?.resize(stage.width, stage.height);
    story.current = standWide(plan, Math.max(0, offset.get() / stage.height), story.current);
    show();
  }, [plan, stage, offset, show]);

  // Its own time begins when it is seen, so the card leans from where it stood.
  const isSeen = useRef(false);
  useEffect(() => {
    let frames = 0;
    let asked = 0;
    const wait = (): void => {
      frames += 1;
      if (frames < PAINTED) {
        asked = requestAnimationFrame(wait);
        return;
      }
      isSeen.current = true;
      onShown(true);
    };
    asked = requestAnimationFrame(wait);
    return () => {
      cancelAnimationFrame(asked);
      isSeen.current = false;
      onShown(false);
    };
  }, [onShown]);

  useEffect(() => {
    let isGone = false;
    let before: number | null = null;
    let quiet = 0;
    const step = (now: number): void => {
      if (isGone) return;
      if (!isSeen.current) {
        requestAnimationFrame(step);
        return;
      }
      const dt = Math.min(Math.max(0, now - (before ?? now)) / 1000, LONGEST);
      before = now;
      const at = Math.max(0, offset.get() / stage.height);
      const moved =
        story.current !== null && goOnWide(plan, story.current, at, dt, pointerRef.current);
      if (moved) show();
      quiet = moved ? 0 : quiet + dt;
      if (quiet > QUIET) resting.set(true);
      else requestAnimationFrame(step);
    };
    const start = (): void => {
      quiet = 0;
      if (!resting.get()) return;
      resting.set(false);
      before = null;
      requestAnimationFrame(step);
    };
    wakeRef.current = start;
    resting.set(true);
    start();
    return () => {
      isGone = true;
      wakeRef.current = () => undefined;
      resting.set(true);
    };
  }, [plan, stage, offset, pointerRef, resting, wakeRef, show]);

  const [Moving] = useState(
    () =>
      function InPlace({
        id,
        style,
        children,
      }: {
        id: string;
        style?: ViewStyle;
        children: ReactNode;
      }) {
        return (
          <WidePart frame={frame} id={id} inPlace {...(style === undefined ? {} : { style })}>
            {children}
          </WidePart>
        );
      },
  );
  const onStage: ViewStyle = useMemo(
    () => ({
      ...LAYER,
      width: landingWide.width,
      height: landingWide.height,
      transform: [{ translateX: stage.left }, { translateY: stage.top }, { scale: stage.scale }],
    }),
    [stage],
  );
  const whole = useWorkletStyle(() => {
    'worklet';
    return { opacity: frame.get()?.scene ?? 0 };
  }, [frame]);
  const noted = useWorkletStyle(() => {
    'worklet';
    return { opacity: frame.get()?.note ?? 0 };
  }, [frame]);
  const part = (id: string, children: ReactNode, style?: ViewStyle): JSX.Element => (
    <WidePart key={id} frame={frame} id={id} {...(style === undefined ? {} : { style })}>
      {children}
    </WidePart>
  );
  const { page, person, room, row, tile } = DRAWN;
  return (
    <View
      style={[COVER, HIDES_OVER]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <Ground frame={frame} which="heroUp" stage={stage} />
      <Ground frame={frame} which="endUp" stage={stage} />
      {part('glow', <Glow />)}
      <View ref={host} style={COVER} />
      <View style={onStage}>
        {part(
          'office',
          <HeroOffice
            office={office}
            box={{ x: 0, y: 0, w: DRAWN.hero.width, h: DRAWN.hero.width * ASPECT }}
          />,
        )}
      </View>
      <Animated.View style={[onStage, whole]}>
        {DRAWN.chips.map((_, index) =>
          part(
            `chip${String(index)}`,
            <IssuePicture index={index}>
              {index > 0 ? null : (
                <Moving id="chosen" style={COVER}>
                  <IssuePicture index={0} isChosen />
                </Moving>
              )}
            </IssuePicture>,
          ),
        )}
        {part(
          'tap',
          <View
            style={{
              width: DRAWN.tap,
              height: DRAWN.tap,
              borderRadius: radius.full,
              backgroundColor: theme.color.brand,
            }}
          />,
          { transformOrigin: 'center' },
        )}
        {part('pin', <Pin />)}
        {part(
          'stem',
          <View
            style={{
              ...DRAWN.stem,
              marginLeft: -DRAWN.stem.width / 2,
              backgroundColor: theme.color.brand,
            }}
          />,
        )}
        {plan.places.includes(4) ? part('chats', <ChatsList open={open} />) : null}
        {part('listTitle', <ListTitle />)}
        {part('second', <WidePersonRow who="holder" open={open} />)}
        {part('third', <WidePersonRow who="candidate" open={open} />)}
        {part('tilePlate', <WidePlate kind="tile" />)}
        {part('pagePlate', <WidePlate kind="page" />)}
        {part('rowPlate', <WidePlate kind="row" />)}
        {part('roomPlate', <WidePlate kind="room" />)}
        {part('tileTop', <TileTop />)}
        {part('pageTop', <Sky width={page.width} height={page.band} />)}
        {part('tile', <TileWords />, { width: tile.width, height: tile.height })}
        <UncoveredPart frame={frame} id="page" width={page.width} height={page.height}>
          <WideOfficePage open={open} moving={Moving} />
        </UncoveredPart>
        {part('row', <WideOfficeRow open={open} moving={Moving} />, {
          width: row.width,
          height: row.height,
        })}
        {plan.places.includes(4) ? (
          <UncoveredPart frame={frame} id="room" width={room.width} height={room.height}>
            <WideRoom open={open} moving={Moving} typingRef={typingRef} />
          </UncoveredPart>
        ) : null}
        {part('art', <WideArt />)}
        {part('mark', <WideMark />)}
        {part('name', <WideName onHero={false} />)}
        {part('nameWhite', <WideName onHero />)}
        {part('personPlate', <WidePlate kind="person" />)}
        {part(
          'personRow',
          <PersonRow name={t('example.holder')} line={t('example.holderLine')} />,
          { width: page.width - 2 * space.x4 },
        )}
        <UncoveredPart frame={frame} id="person" width={person.width} height={person.height}>
          <WidePersonPage open={open} />
        </UncoveredPart>
        {plan.places.includes(5) ? (
          <>
            {open.dms ? part('moreNews', <NewsLine of="chat" />) : null}
            {part('news', <NewsLine of="office" />)}
          </>
        ) : null}
      </Animated.View>
      <Animated.View
        style={[
          {
            position: 'absolute',
            right: Math.max(stage.left, 0) + space.x6,
            bottom: DRAWN.note,
            paddingVertical: space.x1,
            paddingHorizontal: space.x3,
            borderRadius: radius.full,
            backgroundColor: theme.color.well,
          },
          noted,
        ]}
      >
        <Text role="meta" tone="secondary">
          {t('example.note')}
        </Text>
      </Animated.View>
    </View>
  );
}
