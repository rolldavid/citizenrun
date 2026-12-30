import { landingScene, landingWords } from '@citizenrun/shared/landing';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewStyle } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { GradientSurface } from '@/ui/components/gradient-surface';
import { OnGradientSurface } from '@/ui/components/pressable';
import { useReducedMotion } from '@/ui/motion';
import { useScreenReader } from '@/ui/screen-reader';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { LandingClose } from '../components/landing-close';
import { LandingHero } from '../components/landing-hero';
import { LandingStep } from '../components/landing-step';
import { LANDING_TEST_IDS } from '../components/landing-test-ids';
import { SceneWords, STEP_NUMBER } from '../components/scene-words';
import type { Frame } from '../scene/story';
import { useScene } from '../scene/use-scene';
import type { LandingStepId, LandingViewModel } from '../view-models/landing.types';

import { useKeptStep } from './use-kept-step';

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
/** Every scroll is told to the scene. */
const EACH_FRAME = 1;
/** The hero's picture has at least this much of the page under the words. */
const PICTURE_LEAST = 300;

type Box = { width: number; height: number };

/**
 * The start of the site for a person who is not signed in (D-1184). In words it is whole at once, with
 * its pictures under them: what reduced motion, large text, a low window and a phone's screen reader
 * keep. On a phone and a tablet the pictures then become one scene that goes with the scroll.
 */
export function LandingScreenView({ vm }: { vm: LandingViewModel }): JSX.Element {
  const theme = useTheme();
  const { breakpoint, width: windowWidth, freeHeight } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const scene = useScene();
  const isReduced = useReducedMotion();
  const isRead = useScreenReader();
  const isStill = isReduced || isRead;
  const [measured, setMeasured] = useState<Box | null>(null);
  const [heroEnd, setHeroEnd] = useState<number | null>(null);
  const [heights, setHeights] = useState<Partial<Record<LandingStepId, number>>>({});
  const offset = useSharedValue(0);
  const frame = useSharedValue<Frame | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const resting = useSharedValue(true);
  const wakeRef = useRef<() => void>(() => undefined);
  const [wakeScene] = useState(() => () => {
    wakeRef.current();
  });
  const onScroll = useAnimatedScrollHandler((event) => {
    'worklet';
    offset.set(event.contentOffset.y);
    if (resting.get()) scheduleOnRN(wakeScene);
  });

  const box = measured ?? { width: windowWidth, height: freeHeight };
  const { side, object } = landingScene;
  const mayMove = scene !== null && !isStill && breakpoint !== 'expanded' && measured !== null;
  const { steps, open } = vm;
  const route = useMemo(() => (scene === null ? null : scene.routeOf(open)), [scene, open]);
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
    });
  }, [mayMove, scene, route, heroEnd, heights, steps, box.width, box.height, insets]);

  const heroHeight =
    laid === null ? Math.max(box.height, (heroEnd ?? 0) + PICTURE_LEAST) : box.height;
  const hero =
    scene === null || heroEnd === null
      ? null
      : scene.heroOf({ width: box.width, height: heroHeight, heroEnd });
  const keep = useKeptStep({
    scroll,
    offset,
    steps,
    height: box.height,
    width: box.width,
    route: laid === null ? null : route,
  });

  const isWide = breakpoint === 'expanded';
  const isCompact = breakpoint === 'compact';
  const sceneSide = isCompact ? side.compact : side.medium;
  const wordsWidth = isCompact ? box.width - 2 * sceneSide : landingWords.medium;
  const stepSide = size.landing.side[breakpoint];
  const pictureWidth = Math.min(box.width - 2 * stepSide, object);

  useLayoutEffect(() => {
    // Without the scene nothing draws a frame of it, and the next one starts from its own first.
    if (laid === null) frame.set(null);
  }, [laid, frame]);

  return (
    <View
      style={[PAGE, { backgroundColor: theme.color.bg }]}
      onLayout={(event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        setMeasured((known) =>
          known !== null && known.width === width && known.height === height
            ? known
            : { width, height },
        );
      }}
    >
      {scene === null || laid === null || route === null ? null : (
        <scene.TallScene
          plan={laid.plan}
          shape={laid.shape}
          open={open}
          offset={offset}
          frame={frame}
          rest={{ resting, wakeRef }}
          hero={{ office: vm.office, box: hero?.tile ?? null }}
          end={route.length - 1}
        />
      )}
      <AnimatedScroll
        ref={scroll}
        testID={LANDING_TEST_IDS.screen}
        style={PAGE}
        onScroll={onScroll}
        scrollEventThrottle={EACH_FRAME}
      >
        <View style={{ minHeight: heroHeight }}>
          {laid !== null ? null : (
            <View style={COVER}>
              <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero" drift={false}>
                <View
                  style={{ height: heroHeight }}
                  pointerEvents="none"
                  aria-hidden={true}
                  accessibilityElementsHidden={true}
                  importantForAccessibility="no-hide-descendants"
                >
                  {scene === null || hero === null ? null : (
                    <scene.StillHero view={hero.first} office={vm.office} box={hero.tile} />
                  )}
                </View>
              </GradientSurface>
            </View>
          )}
          <OnGradientSurface>
            <LandingHero vm={vm} onEnd={setHeroEnd} />
          </OnGradientSurface>
        </View>
        {laid === null || route === null ? (
          <View
            onLayout={(event) => {
              keep.onSteps(event.nativeEvent.layout.y);
            }}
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
                  <scene.StillPicture
                    step={id}
                    open={open}
                    width={pictureWidth}
                    isFirst={index === 0}
                  />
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
                      laid.plan.wordsTop,
                  },
                ]}
              >
                <LandingStep id={id} open={open} />
              </View>
            ))}
          </View>
        )}
        <LandingClose
          height={laid === null ? 0 : box.height}
          onExplore={vm.onExplore}
          picture={
            scene === null || laid === null ? null : (
              <scene.EndPicture width={box.width} height={box.height} />
            )
          }
        />
      </AnimatedScroll>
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
