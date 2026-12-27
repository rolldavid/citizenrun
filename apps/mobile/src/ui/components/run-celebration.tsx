import { OfficeArtSvg } from '@citizenrun/cards';
import type { JSX } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { motion, useCelebrate, useCelebrationShape } from '@/ui/motion';
import type { CelebrationPath } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useShortcutLayer } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { color, glow, radius, size, space, z } from '@/ui/tokens';
import { useAnnouncer } from '@/ui/use-announcer';

import { usePresence } from './dialog';
import { GradientSurface } from './gradient-surface';
import { Pressable } from './pressable';
import { Text } from './text';

export type RunCelebrationProps = {
  open: boolean;
  /** It goes: after its time, at a press or at a key. Called once for each time it opens. */
  onEnd: () => void;
  office: { title: string; place: string; illustration: string | null };
  /** What comes next, in one line. */
  next: string;
  /** Calls back at any key until the function it answers is called. Left out, only a press ends it. */
  onAnyKey?: (onKey: () => void) => () => void;
  testID?: string;
};

const WINDOW: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  zIndex: z.transition,
  alignItems: 'center',
  justifyContent: 'center',
  overflow: 'hidden',
};
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// The press target fills the window: it is laid as a row, so its box is as tall as the window.
const PRESS: ViewStyle = { ...COVER, flexDirection: 'row' };
const FACE: ViewStyle = { width: '100%', maxWidth: size.signUpDialog, borderRadius: radius.hero };
const INSIDE: ViewStyle = {
  alignItems: 'center',
  paddingVertical: space.x12,
  paddingHorizontal: space.x6,
};
const PLATE: ViewStyle = {
  width: size.heroPlate.wide,
  height: size.heroPlate.wide,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.card,
};
const TITLE: ViewStyle = { marginTop: space.x6 };
const OFFICE: ViewStyle = { marginTop: space.x3 };
const NEXT: ViewStyle = { marginTop: space.x4 };
// On the plate the drawing keeps its light colors in both themes, as on a page's hero.
const PLATE_ROLES = {
  ink: color.light.artStart,
  paper: color.light.surface,
  tone: color.light.artTint,
  spot: color.light.accent,
  body: [color.light.artStart, color.light.artEnd],
} as const;

/** The colors of the shapes, in turn: the ones the hero and its two glows are made of, and white. */
const SHAPE_COLORS = [
  glow.coral.color,
  color.light.surface,
  color.light.artStart,
  glow.sky.color,
  color.light.artEnd,
] as const;
const SIDE = size.celebrationShape;
/** The forms of the shapes, in turn: a dot, a bar, a square, a quarter circle and a larger dot. */
const SHAPE_FORMS: readonly ViewStyle[] = [
  { width: SIDE, height: SIDE, borderRadius: radius.full },
  { width: SIDE / 2, height: SIDE * 2 },
  { width: SIDE, height: SIDE },
  { width: SIDE * 2, height: SIDE * 2, borderTopLeftRadius: SIDE * 2 },
];
const SHAPE_COUNT = 40;
/** The shapes lean up: this share of their way is up for all of them, so more clear the card. */
const LIFT = 0.25;
const FULL_TURN = 360;
/** How far out of the full circle each shape stops, in turn, so they make no ring. */
const REACH = [1, 0.72, 0.9, 0.6, 0.82, 0.68, 0.96] as const;

type Shape = { form: ViewStyle; color: string; path: CelebrationPath };

/** The shapes, spread evenly round the middle. The same ones each time: nothing is left to chance. */
const SHAPES: readonly Shape[] = Array.from({ length: SHAPE_COUNT }, (_, index) => {
  const around = (index / SHAPE_COUNT) * 2 * Math.PI;
  const reach = REACH[index % REACH.length] ?? 1;
  return {
    form: SHAPE_FORMS[index % SHAPE_FORMS.length] ?? {},
    color: SHAPE_COLORS[index % SHAPE_COLORS.length] ?? color.light.surface,
    path: {
      x: Math.sin(around) * reach,
      y: -LIFT - (1 - LIFT) * Math.cos(around) * reach,
      turn: (index % 2 === 0 ? 1 : -1) * FULL_TURN * reach,
    },
  };
});

/** A press this soon after the yes is still that press; the window of the question has then left too. */
const DEAF_MS = motion.duration.sheet + motion.duration.fade;

function ShapeOnItsWay({
  shape,
  clock,
  within,
}: {
  shape: Shape;
  clock: SharedValue<number>;
  within: { width: number; height: number };
}): JSX.Element {
  const moving = useCelebrationShape(clock, shape.path, within);
  return (
    <Animated.View
      style={[{ position: 'absolute' }, shape.form, { backgroundColor: shape.color }, moving]}
    />
  );
}

/**
 * C-RunCelebration (MO-celebrate): stands in the middle of the window once the server has started a
 * run, over everything, with shapes that leave it once and fall. It goes by itself after
 * motion.duration.celebrationHold, or at a press or a key. It is no dialog: it takes no focus and
 * holds none, and a screen reader hears it said.
 */
export function RunCelebration({
  open,
  onEnd,
  office,
  next,
  onAnyKey,
  testID = 'run.celebration',
}: RunCelebrationProps): JSX.Element {
  const { t } = useTranslation('run');
  const { mounted, shown } = usePresence(open);
  const { announce, region } = useAnnouncer(`${testID}-said`);
  const [hears, setHears] = useState(false);
  const said = `${t('celebration.said', { office: office.title })} ${next}`;
  if (!open && hears) {
    setHears(false);
  }
  // The keys of the page rest while it stands.
  useShortcutLayer(open);

  const latest = useRef({ onEnd, said });
  useEffect(() => {
    latest.current = { onEnd, said };
  }, [onEnd, said]);

  useEffect(() => {
    if (!open) return undefined;
    playHaptic('success');
    const listens = setTimeout(() => {
      setHears(true);
      // Said once the window of the question is gone, which hides all that is behind it.
      announce(latest.current.said);
    }, DEAF_MS);
    const ends = setTimeout(() => {
      latest.current.onEnd();
    }, motion.duration.celebrationHold);
    return () => {
      clearTimeout(listens);
      clearTimeout(ends);
    };
  }, [open, announce]);

  useEffect(() => {
    if (!hears || onAnyKey === undefined) return undefined;
    return onAnyKey(() => {
      latest.current.onEnd();
    });
  }, [hears, onAnyKey]);

  return (
    <>
      {region}
      {mounted ? (
        <Celebration
          shown={shown}
          office={office}
          next={next}
          testID={testID}
          onPress={() => {
            if (hears) onEnd();
          }}
        />
      ) : null}
    </>
  );
}

function Celebration({
  shown,
  office,
  next,
  testID,
  onPress,
}: {
  shown: boolean;
  office: RunCelebrationProps['office'];
  next: string;
  testID: string;
  onPress: () => void;
}): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('run');
  const { ground, words, clock, moves } = useCelebrate(shown);
  const within = { width: layout.width / 2, height: layout.height / 2 };
  return (
    <Animated.View style={[WINDOW, { padding: layout.gutter }, ground]} testID={testID}>
      <View style={[COVER, { backgroundColor: theme.color.scrim }]} />
      {moves
        ? SHAPES.map((shape, index) => (
            <ShapeOnItsWay key={index} shape={shape} clock={clock} within={within} />
          ))
        : null}
      <Animated.View style={[FACE, elevationStyle(theme.name, 'overlay'), words]}>
        <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="heroBlock" drift={false}>
          <View style={INSIDE}>
            {office.illustration === null ? null : (
              <View
                style={[PLATE, { backgroundColor: color.light.surface }]}
                aria-hidden={true}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
              >
                <OfficeArtSvg
                  id={office.illustration}
                  size={size.heroPlate.base}
                  roles={PLATE_ROLES}
                />
              </View>
            )}
            <View style={TITLE}>
              <Text role="display" tone="onHero" align="center">
                {t('celebration.title')}
              </Text>
            </View>
            <View style={OFFICE}>
              <Text role="bodyStrong" tone="onHero" align="center">
                {office.title}
              </Text>
              <Text role="body" tone="onHeroSecondary" align="center">
                {office.place}
              </Text>
            </View>
            <View style={NEXT}>
              <Text role="body" tone="onHero" align="center">
                {next}
              </Text>
            </View>
          </View>
        </GradientSurface>
      </Animated.View>
      <View style={PRESS}>
        <Pressable
          role="button"
          label={t('celebration.close')}
          feedback="none"
          // No Tab stop: any key ends it, and the focus stays where it went.
          focusable={false}
          testID={`${testID}-close`}
          onPress={onPress}
        >
          <View style={{ width: layout.width }} />
        </Pressable>
      </View>
    </Animated.View>
  );
}
