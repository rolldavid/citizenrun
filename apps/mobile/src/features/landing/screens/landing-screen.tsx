import { landingScene, landingWords } from '@citizenrun/shared/landing';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewStyle } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { ShownCard } from '@/lib/server-view';
import { head } from '@/platform/head';
import { OnGradientSurface } from '@/ui/components/pressable';
import { useReducedMotion } from '@/ui/motion';
import { useScreenReader } from '@/ui/screen-reader';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { StatusBar } from '@/ui/status-bar';
import { size, space } from '@/ui/tokens';

import { LandingClose } from '../components/landing-close';
import { LandingGround } from '../components/landing-ground';
import { LandingHero } from '../components/landing-hero';
import { LandingStep } from '../components/landing-step';
import { LANDING_TEST_IDS } from '../components/landing-test-ids';
import { SceneWords, STEP_NUMBER } from '../components/scene-words';
import { stageIn } from '../components/stage';
import type { Line } from '../scene/quiet';
import type { Frame } from '../scene/story';
import { useScene, useWideScene } from '../scene/use-scene';
import { useStops } from '../scene/use-stops';
import type { WideFrame } from '../scene/wide/frame';
import type { LandingStepId, LandingViewModel } from '../view-models/landing.types';

import { useKeptStep } from './use-kept-step';
import { useStatusBar } from './use-status-bar';

const AnimatedScroll = Animated.createAnimatedComponent(ScrollView);

const PAGE: ViewStyle = { flex: 1 };
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const STEPS: ViewStyle = { width: '100%', maxWidth: size.landingMax.base, alignSelf: 'center' };
const UNSEEN: ViewStyle = { position: 'absolute', left: 0, right: 0, opacity: 0 };
const UNDER: ViewStyle = { gap: space.x8 };
/** On a wide window a step's words and its pictures stand side by side, and change sides each time. */
const BESIDE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x12,
};
const TURNED: ViewStyle = { flexDirection: 'row-reverse' };
const HALF: ViewStyle = { flex: 1 };
/** Where a wide window's words stand for a reader, as a share of its height. */
const WORDS_AT = 0.4;
/** Every scroll is told to the scene. */
const EACH_FRAME = 1;
/** The hero's picture has at least this much of the page under the words. */
const PICTURE_LEAST = 300;

type Box = { width: number; height: number };

/** A phone paints a new ground a moment later: the still one lies over it for this long at least. */
const PAINT_MS = 400;

/** True once what came with `isThere` has had the time to be painted. */
function usePainted(isThere: boolean): boolean {
  const [isPainted, setPainted] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => {
        setPainted(isThere);
      },
      isThere ? PAINT_MS : 0,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [isThere]);
  return isPainted;
}

/** The scene waits this long for the hero's card; past it the card is not coming. */
const CARD_WAIT_MS = 3_000;

/** False while the hero's card is on its way: the scene would stand without it for a moment. */
function useCardSettled(hasOffice: boolean, isDrawn: boolean): boolean {
  const [hasWaited, setWaited] = useState(false);
  const waits = hasOffice && !isDrawn && !hasWaited;
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => {
      setWaited(true);
    }, CARD_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waits]);
  return !waits;
}

/**
 * The start of the site for a person who is not signed in (D-1184). In words it is whole at once, with
 * its pictures under them: what reduced motion, large text, a low window and a phone's screen reader
 * keep. The pictures then become one scene that goes with the scroll: an upright one on a phone and a
 * tablet, and in a wide window one over a map of light.
 */
export function LandingScreenView({ vm }: { vm: LandingViewModel }): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('landing');
  const { breakpoint, width: windowWidth, freeHeight, fontScale } = useBreakpoint();
  const grown = theme.textScale * fontScale;
  const insets = useSafeAreaInsets();
  const scene = useScene();
  const isReduced = useReducedMotion();
  const isRead = useScreenReader();
  const isStill = isReduced || isRead;
  const [measured, setMeasured] = useState<Box | null>(null);
  const [heroEnd, setHeroEnd] = useState<number | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const [heights, setHeights] = useState<Partial<Record<LandingStepId, number>>>({});
  const offset = useSharedValue(0);
  const frame = useSharedValue<Frame | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const resting = useSharedValue(true);
  const wakeRef = useRef<() => void>(() => undefined);
  const [wakeScene] = useState(() => () => {
    wakeRef.current();
  });
  const { style: barStyle, onScrolled, setGrounds } = useStatusBar();
  // Until the first scroll the still ground stays over the scene's, which is the same picture.
  const [hasLeft, setLeft] = useState(false);
  const leaves = useSharedValue(false);
  const onScroll = useAnimatedScrollHandler((event) => {
    'worklet';
    offset.set(event.contentOffset.y);
    if (event.contentOffset.y > 0 && !leaves.get()) {
      leaves.set(true);
      scheduleOnRN(setLeft, true);
    }
    onScrolled(event.contentOffset.y);
    if (resting.get()) scheduleOnRN(wakeScene);
  });

  const box = measured ?? { width: windowWidth, height: freeHeight };
  const { side, object } = landingScene;
  const { steps, open } = vm;
  const stage = useMemo(() => stageIn(box.width, box.height), [box.width, box.height]);
  const wideFrame = useSharedValue<WideFrame | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  // A browser that cannot draw the map of light has the upright scene instead.
  const [isDark, setDark] = useState(false);
  const [loseLight] = useState(() => () => {
    setDark(true);
  });
  const mayMoveAtAll = scene !== null && !isStill && measured !== null;
  const asksWide = mayMoveAtAll && stage !== null && !isDark;
  const { wide, hasFailed } = useWideScene(asksWide);
  // The card of the server's view stands until the app's own is drawn whole.
  const [hasOwnCard, setOwnCard] = useState(false);
  const isCardSettled = useCardSettled(vm.office !== null, hasOwnCard);
  const isWideAsked = asksWide && !hasFailed;
  const widePlan = useMemo(
    () => (wide === null || !isWideAsked || !isCardSettled ? null : wide.widePlanOf(open)),
    [wide, isWideAsked, isCardSettled, open],
  );
  const mayMove = mayMoveAtAll && !isWideAsked;
  const route = useMemo(() => {
    if (wide !== null && widePlan !== null) return wide.wideRouteOf(widePlan);
    return scene === null ? null : scene.routeOf(open);
  }, [scene, wide, widePlan, open]);
  const laid = useMemo(() => {
    if (!mayMove || route === null || heroEnd === null) return null;
    const words = [0, 0, 0, 0, 0];
    for (const id of steps) {
      const height = heights[id];
      if (height === undefined) return null;
      words[STEP_NUMBER[id] - 1] = height;
    }
    return scene.layOut(route, {
      width: box.width,
      height: box.height,
      words,
      heroEnd,
      insets: { top: insets.top, bottom: insets.bottom },
      grown,
    });
  }, [mayMove, scene, route, heroEnd, heights, steps, box.width, box.height, insets, grown]);

  const isMoving = laid !== null || widePlan !== null;
  // The wide scene is under the still ground until it is painted, with the same card in the same place.
  const [isWideShown, setWideShown] = useState(false);
  const isPainted = usePainted(laid !== null);
  const isSceneSeen =
    widePlan === null ? laid !== null && isPainted && hasLeft && isCardSettled : isWideShown;
  const heroHeight =
    isMoving || stage !== null ? box.height : Math.max(box.height, (heroEnd ?? 0) + PICTURE_LEAST);
  const hero =
    scene === null || heroEnd === null
      ? null
      : scene.heroOf({ width: box.width, height: heroHeight, heroEnd }, line);
  const [closeTop, setCloseTop] = useState<number | null>(null);
  const keep = useKeptStep({
    scroll,
    offset,
    steps,
    startsAt: vm.startsAt,
    height: box.height,
    width: box.width,
    route: isMoving ? route : null,
  });

  const held = useStops(scroll, isMoving ? route : null, box.height);

  const isWide = breakpoint === 'expanded';
  const isCompact = breakpoint === 'compact';
  const sceneSide = isCompact ? side.compact : side.medium;
  const wordsWidth = isCompact ? box.width - 2 * sceneSide : landingWords.medium;
  const stepSide = size.landing.side[breakpoint];
  const pictureWidth = Math.min(box.width - 2 * stepSide, object);

  useLayoutEffect(() => {
    // Without the scene nothing draws a frame of it, and the next one starts from its own first.
    if (laid === null) frame.set(null);
    if (widePlan === null) wideFrame.set(null);
  }, [laid, frame, widePlan, wideFrame]);
  useLayoutEffect(() => {
    // In the scene the hero's ground is gone before the words on it are.
    setGrounds({ heroEnd: (laid?.plan.edges[0] ?? 1) * heroHeight, closeTop });
  }, [setGrounds, laid, heroHeight, closeTop]);

  return (
    <View
      style={[PAGE, { backgroundColor: theme.color.bg }]}
      onPointerMove={(event) => {
        if (widePlan === null || event.nativeEvent.pointerType !== 'mouse') return;
        const { clientX, clientY } = event.nativeEvent;
        pointer.current = { x: (clientX / box.width) * 2 - 1, y: (clientY / box.height) * 2 - 1 };
        if (resting.get()) wakeScene();
      }}
      onLayout={(event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        // Behind another page it has no size, and stays as it was for the way back.
        if (width === 0 || height === 0) return;
        setMeasured((known) =>
          known !== null && known.width === width && known.height === height
            ? known
            : { width, height },
        );
      }}
    >
      <head.Title>{t('page.title')}</head.Title>
      <StatusBar style={barStyle} />
      {scene === null || laid === null || route === null ? null : (
        <scene.TallScene
          plan={laid.plan}
          shape={laid.shape}
          open={open}
          offset={offset}
          frame={frame}
          rest={{ resting, wakeRef }}
          hero={{ office: vm.office, box: hero?.tile ?? null }}
          quiet={hero?.quiet ?? null}
          end={route.length - 1}
        />
      )}
      {wide === null || widePlan === null || stage === null || line === null ? null : (
        <wide.WideScene
          plan={widePlan}
          stage={stage}
          line={line}
          open={open}
          offset={offset}
          frame={wideFrame}
          rest={{ resting, wakeRef }}
          pointerRef={pointer}
          office={vm.office}
          onLost={loseLight}
          onShown={setWideShown}
        />
      )}
      <AnimatedScroll
        ref={scroll}
        testID={LANDING_TEST_IDS.screen}
        {...held.props}
        style={[PAGE, held.props.style]}
        onScroll={onScroll}
        scrollEventThrottle={EACH_FRAME}
        // The words would leave the picture that stands behind them.
        bounces={false}
        overScrollMode="never"
      >
        {held.marks}
        <View
          style={{ minHeight: heroHeight }}
          onLayout={(event) => {
            // The steps begin where it ends; a view is told of a new size, and not of a new place.
            keep.onSteps(event.nativeEvent.layout.height);
          }}
        >
          {isSceneSeen ? null : (
            <View style={COVER}>
              <LandingGround width={box.width} height={heroHeight} isWide={stage !== null}>
                <View
                  style={{ height: heroHeight }}
                  pointerEvents="none"
                  aria-hidden={true}
                  accessibilityElementsHidden={true}
                  importantForAccessibility="no-hide-descendants"
                >
                  {scene === null || hero === null ? null : (
                    <scene.StillHero
                      view={isWideAsked ? null : hero.first}
                      quiet={hero.quiet}
                      office={vm.office}
                      box={hero.tile}
                      onDrawn={setOwnCard}
                    />
                  )}
                  {hasOwnCard ? null : <ShownCard windowWidth={windowWidth} />}
                </View>
              </LandingGround>
            </View>
          )}
          <OnGradientSurface>
            <LandingHero
              vm={vm}
              stage={stage}
              frame={wideFrame}
              onLine={setLine}
              onEnd={setHeroEnd}
            />
          </OnGradientSurface>
        </View>
        {!isMoving || route === null ? (
          <View
            style={[
              STEPS,
              { paddingHorizontal: stepSide, paddingVertical: space.x12, gap: 2 * space.x12 },
            ]}
          >
            {steps.map((id, index) => (
              <View
                key={id}
                onLayout={(event) => {
                  keep.onStep(id, event.nativeEvent.layout.y);
                }}
                style={isWide ? [BESIDE, index % 2 === 0 ? null : TURNED] : UNDER}
              >
                <View style={isWide ? HALF : null}>
                  <LandingStep id={id} open={open} />
                </View>
                {scene === null ? null : (
                  <scene.StillPicture step={id} open={open} width={pictureWidth} grown={grown} />
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={{ height: (route.length - 1) * box.height }}>
            {steps.map((id) => (
              <View
                key={id}
                style={[
                  UNSEEN,
                  {
                    top:
                      (scene?.stopOf(route, id) ?? 1) * box.height -
                      box.height +
                      (laid?.plan.wordsTop ?? box.height * WORDS_AT),
                  },
                ]}
              >
                <LandingStep id={id} open={open} />
              </View>
            ))}
          </View>
        )}
        <View
          onLayout={(event) => {
            setCloseTop(event.nativeEvent.layout.y);
          }}
        >
          <LandingClose
            width={box.width}
            height={isMoving ? box.height : 0}
            stage={stage}
            frame={wideFrame}
            isOnScene={widePlan !== null}
            map={vm.map}
            onNearExplore={vm.onNearExplore}
            picture={
              scene === null || laid === null ? null : (
                <scene.EndPicture width={box.width} height={box.height} />
              )
            }
          />
        </View>
      </AnimatedScroll>
      {wide === null || widePlan === null || stage === null ? null : (
        <wide.WideWords steps={steps} open={open} stage={stage} frame={wideFrame} />
      )}
      {mayMove ? (
        <SceneWords
          steps={steps}
          open={open}
          frame={frame}
          box={{
            left: (box.width - wordsWidth) / 2,
            width: wordsWidth,
            top: laid?.plan.wordsTop ?? 0,
            isCentered: !isCompact,
          }}
          onHeight={(id, height) => {
            setHeights((known) => (known[id] === height ? known : { ...known, [id]: height }));
          }}
        />
      ) : null}
    </View>
  );
}
