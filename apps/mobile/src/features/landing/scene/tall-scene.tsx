import { landingScene, landingTimes } from '@citizenrun/shared/landing';
// The upright scene: one map behind everything and one object that goes through it (D-1184). It draws
// what story.ts answers for the scroll, on the thread that scrolls, and only moves and fades.
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated, { useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import { EdgeFade } from '@/ui/components/edge-fade';
import { Text } from '@/ui/components/text';
import { useWorkletStyle } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { LandingGround } from '../components/landing-ground';
import { stageIn } from '../components/stage';
import type { LandingOpen } from '../view-models/landing.types';

import type { Shape } from './layout';
import { HeroOffice } from './hero-picture';
import type { HeroOfficeProps } from './hero-picture';
import {
  COUNTRY_SCALE,
  COUNTRY_SIZE,
  CountryMap,
  HOME_SCALE,
  HOME_SIZE,
  HomeMap,
  Pin,
} from './map';
import {
  CampaignOffice,
  CampaignPerson,
  Conversation,
  NewsOfOffice,
  OfficeCard,
  OfficeDrawing,
  OfficeMark,
  OfficeName,
  OfficePage,
  PersonPage,
  Plate,
} from './objects';
import type { Touch } from './objects';
import { easeEntrance, frameOf, goOn, standAt } from './story';
import type { Frame, PlaceId, Plan, Story } from './story';

export type FrameValue = SharedValue<Frame | null>;

const LAYER: ViewStyle = { position: 'absolute', left: 0, top: 0, transformOrigin: 'top left' };
const HOME_BOX = { width: HOME_SIZE, height: HOME_SIZE } as const;
const HIDES_OVER: ViewStyle = { overflow: 'hidden' };
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const CLIPPED: ViewStyle = {
  overflow: 'hidden',
  borderBottomLeftRadius: radius.hero,
  borderBottomRightRadius: radius.hero,
};
/** The eye's distance from the map, in points. */
const EYE = 900;
const UNSEEN: ViewStyle = { opacity: 0 };
/** The longest step the story takes at once: a tab that was away does not jump. */
const LONGEST = 0.05;
/** Seconds without a change after which the clock stops until the next scroll. */
const QUIET = 0.4;
const MS = landingTimes;
const { card, pin: PIN } = landingScene;
const NAME_HALF = 13;
/** The fade is drawn for the foot of a column; turned over it stands at the head of the window. */
const TURNED: ViewStyle = { ...COVER, transform: [{ rotate: '180deg' }] };
const SOLID_FROM = 0.28;

/** Whether the story's clock rests, and what the scroll wakes it with. */
export type Wake = { resting: SharedValue<boolean>; wakeRef: RefObject<() => void> };

/**
 * Plays the story for the scroll in `offset` (points) and writes what there is to draw. It counts
 * frames only while something moves, on the thread that draws.
 */
function useStory(plan: Plan, offset: SharedValue<number>, frame: FrameValue, rest: Wake): void {
  const { resting, wakeRef } = rest;
  const plans = useSharedValue<Plan>(plan);
  const played = useSharedValue<Plan | null>(null);
  const story = useSharedValue<Story | null>(null);
  const before = useSharedValue(0);
  const quiet = useSharedValue(0);
  const isGone = useSharedValue(false);
  const step = useCallback(
    function next(now: number): void {
      'worklet';
      if (isGone.get()) return;
      const dt = Math.min(Math.max(0, now - before.get()) / 1000, LONGEST);
      before.set(now);
      const here = plans.get();
      const scroll = Math.max(0, offset.get() / here.height);
      const held = story.get();
      if (held === null || played.get() !== here) {
        const first = standAt(here, scroll, held);
        played.set(here);
        story.set(first);
        frame.set(frameOf(first, here));
      } else {
        const gone = goOn(held, here, scroll, dt);
        if (gone.story !== held) story.set(gone.story);
        if (gone.moved) {
          quiet.set(0);
          frame.set(frameOf(gone.story, here));
        } else {
          quiet.set(quiet.get() + dt);
        }
      }
      if (quiet.get() > QUIET) resting.set(true);
      else requestAnimationFrame(next);
    },
    [plans, played, offset, story, frame, before, quiet, resting, isGone],
  );
  const start = useCallback((): void => {
    'worklet';
    quiet.set(0);
    if (!resting.get()) return;
    resting.set(false);
    before.set(Infinity);
    requestAnimationFrame(step);
  }, [quiet, resting, before, step]);
  useEffect(() => {
    isGone.set(false);
    wakeRef.current = () => {
      scheduleOnUI(start);
    };
    return () => {
      wakeRef.current = () => undefined;
      isGone.set(true);
      resting.set(true);
    };
  }, [start, wakeRef, isGone, resting]);
  useLayoutEffect(() => {
    plans.set(plan);
    scheduleOnUI(start);
  }, [plan, plans, start]);
}

type PartProps = { frame: FrameValue; id: PlaceId; style: ViewStyle; children: ReactNode };

function PlatePart({ frame, id, style, children }: PartProps): JSX.Element {
  const drawn = useWorkletStyle(() => {
    'worklet';
    const part = frame.get()?.plates[id];
    if (part === undefined || part.o === 0) return UNSEEN;
    return {
      opacity: part.o,
      transform: [
        { translateX: part.x },
        { translateY: part.y },
        { scaleX: part.sx },
        { scaleY: part.sy },
      ],
    };
  }, [frame, id]);
  return <Animated.View style={[LAYER, style, drawn]}>{children}</Animated.View>;
}

function ContentPart({ frame, id, style, children }: PartProps): JSX.Element {
  const drawn = useWorkletStyle(() => {
    'worklet';
    const part = frame.get()?.contents[id];
    if (part === undefined || part.o === 0) return UNSEEN;
    return {
      opacity: part.o,
      transform: [{ translateX: part.x }, { translateY: part.y }, { scale: part.sx }],
    };
  }, [frame, id]);
  return <Animated.View style={[LAYER, style, drawn]}>{children}</Animated.View>;
}

function SecondRow({ frame, style, children }: Omit<PartProps, 'id'>): JSX.Element {
  const drawn = useWorkletStyle(() => {
    'worklet';
    const part = frame.get()?.second;
    if (part === undefined || part.o === 0) return UNSEEN;
    return { opacity: part.o, transform: [{ translateX: part.x }, { translateY: part.y }] };
  }, [frame]);
  return <Animated.View style={[LAYER, style, drawn]}>{children}</Animated.View>;
}

/** The travelling name: dark, white, or white over the person's page. */
function NamePart({
  frame,
  how,
}: {
  frame: FrameValue;
  how: 'nameDark' | 'nameWhite' | 'nameOver';
}): JSX.Element {
  const drawn = useWorkletStyle(() => {
    'worklet';
    const now = frame.get();
    if (now === null || now[how] === 0) return UNSEEN;
    const { x, y, s } = now.name;
    return {
      opacity: now[how],
      transform: [{ translateX: x }, { translateY: y - NAME_HALF * s }, { scale: s }],
    };
  }, [frame, how]);
  return (
    <Animated.View style={[LAYER, drawn]}>
      <OfficeName onHero={how !== 'nameDark'} />
    </Animated.View>
  );
}

function ArtPart({ frame, how }: { frame: FrameValue; how: 'drawing' | 'glyph' }): JSX.Element {
  const side = how === 'drawing' ? card.artSide : size.officeTile.lg;
  const drawn = useWorkletStyle(() => {
    'worklet';
    const now = frame.get();
    if (now === null || now[how] === 0) return UNSEEN;
    const { x, y, s } = now.art;
    return {
      opacity: now[how],
      transform: [{ translateX: x - s / 2 }, { translateY: y - s / 2 }, { scale: s / side }],
    };
  }, [frame, how, side]);
  return (
    <Animated.View style={[LAYER, drawn]}>
      {how === 'drawing' ? <OfficeDrawing /> : <OfficeMark />}
    </Animated.View>
  );
}

/** A drawing of the map that the camera moves as a whole, about its own middle. */
function MapPart({
  frame,
  how,
  drawnSize,
  scale,
  children,
}: {
  frame: FrameValue;
  how: 'country' | 'home';
  drawnSize: { width: number; height: number };
  scale: number;
  children: ReactNode;
}): JSX.Element {
  const { width, height } = drawnSize;
  const drawn = useWorkletStyle(() => {
    'worklet';
    const now = frame.get();
    if (now === null || now[how] === 0) return UNSEEN;
    const { x, y, zoom, tilt } = now.view;
    return {
      opacity: now[how],
      transform: [
        { translateX: x - width / 2 },
        { translateY: y - height / 2 },
        { perspective: EYE },
        { rotateX: `${String(tilt)}deg` },
        { scale: zoom / scale },
      ],
    };
  }, [frame, how, width, height, scale]);
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width, height }, drawn]}>
      {children}
    </Animated.View>
  );
}

function PinPart({ frame }: { frame: FrameValue }): JSX.Element {
  const drawn = useWorkletStyle(() => {
    'worklet';
    const now = frame.get();
    if (now === null || now.pin === 0) return UNSEEN;
    return {
      opacity: now.pin,
      transform: [{ translateX: now.view.x - PIN.width / 2 }, { translateY: now.view.y - PIN.tip }],
    };
  }, [frame]);
  return (
    <Animated.View style={[LAYER, drawn]}>
      <Pin />
    </Animated.View>
  );
}

const RING_SIDE = 520;
const RINGS = [0, 1, 2] as const;
/** The rings follow each other by this much, in seconds, and each is gone after a second and a bit. */
const RING_AFTER = 0.14;
const RING_FOR = 1.2;

/** The rings the notice sends out over the map, once. */
function Ring({ frame, turn }: { frame: FrameValue; turn: number }): JSX.Element {
  const theme = useTheme();
  const drawn = useWorkletStyle(() => {
    'worklet';
    const now = frame.get();
    const since = (now?.touched[6] ?? -1) - turn * RING_AFTER;
    if (now === null || since <= 0 || since >= RING_FOR || now.home === 0) return UNSEEN;
    const share = easeEntrance(since / RING_FOR);
    return {
      opacity: (1 - share) * now.home,
      transform: [
        { translateX: now.view.x - RING_SIDE / 2 },
        { translateY: now.view.y - RING_SIDE / 2 },
        { perspective: EYE },
        { rotateX: `${String(now.view.tilt)}deg` },
        { scale: 0.12 + 0.88 * share },
      ],
    };
  }, [frame, turn]);
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: 0,
          top: 0,
          width: RING_SIDE,
          height: RING_SIDE,
          borderRadius: radius.full,
          borderWidth: rule.focus,
          borderColor: theme.color.brand,
        },
        drawn,
      ]}
    />
  );
}

/** The ground of the hero, which goes up over its picture as its words leave. */
function Sky({
  frame,
  plan,
  children,
}: {
  frame: FrameValue;
  plan: Plan;
  children: ReactNode;
}): JSX.Element {
  const { width, height } = plan;
  const edge = useWorkletStyle(() => {
    'worklet';
    const up = frame.get()?.up ?? 0;
    return { opacity: up < height - 1 ? 1 : 0, transform: [{ translateY: -up }] };
  }, [frame, height]);
  const still = useWorkletStyle(() => {
    'worklet';
    return { transform: [{ translateY: frame.get()?.up ?? 0 }] };
  }, [frame]);
  return (
    <Animated.View style={[COVER, CLIPPED, edge]}>
      <Animated.View style={[COVER, still]}>
        <LandingGround width={width} height={height} isWide={stageIn(width, height) !== null}>
          <View style={{ height }}>{children}</View>
        </LandingGround>
      </Animated.View>
    </Animated.View>
  );
}

/** Under the words the ground is whole, and it ends softly over the map. */
function Veil({ frame, height }: { frame: FrameValue; height: number }): JSX.Element {
  const theme = useTheme();
  const drawn = useWorkletStyle(() => {
    'worklet';
    return { opacity: frame.get()?.veil ?? 0 };
  }, [frame]);
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0, right: 0, height }, drawn]}>
      <EdgeFade side="below" ground={theme.color.bg} solidFrom={SOLID_FROM} style={TURNED} />
    </Animated.View>
  );
}

function SlidingName({ frame, plan }: { frame: FrameValue; plan: Plan }): JSX.Element {
  const at = plan.places[3]?.name ?? { x: 0, y: 0, s: 1 };
  const drawn = useWorkletStyle(() => {
    'worklet';
    return { opacity: frame.get()?.sliding === true ? 1 : 0 };
  }, [frame]);
  return (
    <Animated.View
      style={[
        LAYER,
        { left: at.x, top: at.y - NAME_HALF * at.s, transform: [{ scale: at.s }] },
        drawn,
      ]}
    >
      <OfficeName onHero />
    </Animated.View>
  );
}

function Note({ frame, end }: { frame: FrameValue; end: number }): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const drawn = useWorkletStyle(() => {
    'worklet';
    const now = frame.get();
    return { opacity: now !== null && now.pin > 0 && now.at < end ? 1 : 0 };
  }, [frame, end]);
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: space.x4,
          bottom: space.x2,
          marginRight: space.x4,
          paddingVertical: space.x1,
          paddingHorizontal: space.x3,
          borderRadius: radius.full,
          backgroundColor: theme.color.well,
        },
        drawn,
      ]}
    >
      <Text role="meta" tone="secondary">
        {t('example.note')}
      </Text>
    </Animated.View>
  );
}

/** The last touches of a place, played once from the time the story keeps for it. */
function touchOf(frame: FrameValue, id: PlaceId): Touch {
  return function Touched({ how, children }) {
    const drawn = useWorkletStyle(() => {
      'worklet';
      const since = frame.get()?.touched[id] ?? -1;
      if (since < 0) return UNSEEN;
      const share = easeEntrance((since * 1000) / MS.touch);
      return how === 'stamp'
        ? { opacity: Math.min(1, share * 4), transform: [{ scale: share }] }
        : { opacity: share, transform: [{ translateY: 14 * (1 - share) }] };
    }, [how]);
    return <Animated.View style={drawn}>{children}</Animated.View>;
  };
}

export type TallSceneProps = {
  plan: Plan;
  shape: Shape;
  open: LandingOpen;
  /** How far the page is scrolled, in points. */
  offset: SharedValue<number>;
  frame: FrameValue;
  rest: Wake;
  /** The real office of the hero, and where it stands. */
  hero: HeroOfficeProps;
  /** Up to where the example is named as one, in windows of the scroll. */
  end: number;
};

const PLACES_UNDER = [1, 2, 4, 5, 6] as const;

/** The whole scene behind the page: a picture, hidden from readers, that takes no press. */
export function TallScene({
  plan,
  shape,
  open,
  offset,
  frame,
  rest,
  hero,
  end,
}: TallSceneProps): JSX.Element {
  useStory(plan, offset, frame, rest);
  const [stamped] = useState(() => touchOf(frame, 1));
  const [answered] = useState(() => touchOf(frame, 5));
  const boxOf = (id: PlaceId): ViewStyle => {
    const { w, h } = plan.places[id] ?? { w: 0, h: 0 };
    return { width: w, height: h };
  };
  const inside = {
    1: <OfficeCard touch={stamped} />,
    2: <OfficePage shape={shape} open={open} />,
    4: <CampaignOffice shape={shape} open={open} />,
    5: <Conversation shape={shape} open={open} touch={answered} />,
    6: <NewsOfOffice />,
  } as const;
  const shown = PLACES_UNDER.filter((id) => plan.route.includes(id));
  return (
    <View
      style={[COVER, HIDES_OVER]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {/* A plane of its own: an iPhone sorts what lies tilted by depth, and would draw it over the cards. */}
      <View style={[COVER, HIDES_OVER]} collapsable={false}>
        <MapPart frame={frame} how="country" drawnSize={COUNTRY_SIZE} scale={COUNTRY_SCALE}>
          <CountryMap onHero={false} />
        </MapPart>
        <MapPart frame={frame} how="home" drawnSize={HOME_BOX} scale={HOME_SCALE}>
          <HomeMap />
        </MapPart>
        {shown.includes(6)
          ? RINGS.map((turn) => <Ring key={turn} frame={frame} turn={turn} />)
          : null}
      </View>
      <Veil frame={frame} height={plan.wordsTop + landingScene.fade} />
      <PinPart frame={frame} />
      {shown.map((id) => (
        <PlatePart key={id} frame={frame} id={id} style={boxOf(id)}>
          <Plate place={id} shape={shape} />
        </PlatePart>
      ))}
      {shown.map((id) => (
        <ContentPart key={id} frame={frame} id={id} style={boxOf(id)}>
          {inside[id]}
        </ContentPart>
      ))}
      <SecondRow frame={frame} style={{ width: plan.places[4]?.w ?? 0 }}>
        <CampaignPerson shape={shape} open={open} />
      </SecondRow>
      <ArtPart frame={frame} how="drawing" />
      <ArtPart frame={frame} how="glyph" />
      <NamePart frame={frame} how="nameDark" />
      <NamePart frame={frame} how="nameWhite" />
      <PlatePart frame={frame} id={3} style={boxOf(3)}>
        <Plate place={3} shape={shape} />
      </PlatePart>
      <ContentPart frame={frame} id={3} style={boxOf(3)}>
        <PersonPage shape={shape} open={open} />
        <SlidingName frame={frame} plan={plan} />
      </ContentPart>
      <NamePart frame={frame} how="nameOver" />
      <Note frame={frame} end={end} />
      <Sky frame={frame} plan={plan}>
        <MapPart frame={frame} how="country" drawnSize={COUNTRY_SIZE} scale={COUNTRY_SCALE}>
          <CountryMap onHero />
        </MapPart>
        <HeroOffice {...hero} />
      </Sky>
    </View>
  );
}
