import type { TFunction } from '@citizenrun/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { AuthScreen } from '@/features/auth';
import { useDistrictReveal } from '@/features/explore';
import { RevealMapBox } from '@/features/onboarding/components/reveal-map-box';
import type { RevealMapState } from '@/features/onboarding/components/reveal-map-box';
import { HELD, RevealRows } from '@/features/onboarding/components/reveal-rows';
import { RevealSummary } from '@/features/onboarding/components/reveal-summary';
import { StepFooter } from '@/features/onboarding/components/step-footer';
import type { DistrictRevealViewModel } from '@/features/onboarding/view-models/reveal.types';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { playHaptic } from '@/ui/haptic';
import { motion, useFade, useReducedMotion, useRise } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { space } from '@/ui/tokens';

const REVEAL_NAMESPACES = ['onboarding', 'common', 'explore'] as const;

const TEST_IDS = {
  screen: 'onboarding.reveal',
  mayInclude: 'onboarding.reveal-may-include',
  approximate: 'onboarding.reveal-approximate',
  continue: 'onboarding.reveal-continue',
} as const;

/** Over the rows the map is 4:5, and at most this share of the window's height. */
const MAP_RATIO = 5 / 4;
const MAP_HEIGHT_SHARE = 0.56;
/** The room between the map and the window's edges, where it stands over the rows. */
const MAP_SIDE = space.x3;
const FULL: ViewStyle = { flex: 1 };
const AFTER_ROWS: ViewStyle = { marginTop: space.x4, gap: space.x4 };

/**
 * SCR-onboarding-reveal: where the person lives, as districts and offices. The map of the districts
 * fills the left half of a wide window and stands over the rows on a narrower one; beside it one
 * sentence with the two real numbers, a card for each district, and one button. The districts are
 * drawn one at a time, smallest first, in the color of their level, and each one's card rises as it
 * lands; the map then settles on the person's own districts (D-1100). The sentence, the cards
 * of districts with no outline and the notes rise with the last district. Under reduced motion, and when the map
 * cannot join in, everything arrives at once. No figure counts up, and the button never waits. Drawn by
 * the location step in place of its content: it has no route of its own.
 */
export function OnboardingRevealScreenView({ vm }: { vm: DistrictRevealViewModel }): JSX.Element {
  const { t } = useTranslation(REVEAL_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const words = t as unknown as TFunction;
  const layout = useBreakpoint();
  const tight = useTight();
  const reducedMotion = useReducedMotion();
  const [mapState, setMapState] = useState<RevealMapState>('loading');

  // MO-district-reveal: one by one only where motion is allowed and there is a map to draw on.
  const sequenceOn =
    vm.sequence &&
    !reducedMotion &&
    vm.districts.length > 0 &&
    vm.map.status !== 'error' &&
    mapState !== 'error' &&
    mapState !== 'unsupported';
  const reveal = useDistrictReveal(vm.districts, sequenceOn, mapState === 'ready');

  // Where everything arrives at once, the map and the panel fade in once, together. A reveal that
  // began as a sequence never fades, whatever it turns into.
  const [fades] = useState(() => !vm.sequence || reducedMotion);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    // Drawn clear first, so the fade has somewhere to come from.
    const frame = requestAnimationFrame(() => {
      setArrived(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const fade = useFade(arrived);

  // DS-haptics: a district that lands in the sequence is felt, and the last one, which brings the
  // closing line, as a success. Nothing is felt where everything arrives at once.
  const felt = useRef(reveal.shown);
  useEffect(() => {
    const before = felt.current;
    felt.current = reveal.shown;
    if (reveal.stepMs > 0 && reveal.shown === before + 1) {
      playHaptic(reveal.done ? 'success' : 'light');
    }
  }, [reveal.shown, reveal.stepMs, reveal.done]);

  const drawn = useMemo(
    () => new Set(reveal.order.slice(0, reveal.shown).map((district) => district.districtId)),
    [reveal.order, reveal.shown],
  );
  const rise = useRise(reveal.done, motion.distance.riseIncoming, motion.duration.revealStep);

  const wide = layout.breakpoint === 'expanded';
  const compact = layout.breakpoint === 'compact';
  const hasMap =
    vm.districts.length > 0 &&
    vm.map.status !== 'error' &&
    mapState !== 'error' &&
    mapState !== 'unsupported';
  const once = fades ? fade : null;
  const map = hasMap ? (
    <Animated.View style={[wide ? FULL : null, once]}>
      <RevealMapBox
        vm={vm}
        order={reveal.order}
        shown={reveal.shown}
        settled={reveal.settled}
        stepMs={reveal.stepMs}
        height={
          wide
            ? 'half'
            : Math.round(
                Math.min(
                  (layout.width - 2 * MAP_SIDE) * MAP_RATIO,
                  MAP_HEIGHT_SHARE * layout.freeHeight,
                ),
              )
        }
        onStateChange={setMapState}
      />
    </Animated.View>
  ) : null;
  const action = {
    label: t('onboarding:reveal.action'),
    onPress: vm.onDone,
    testID: TEST_IDS.continue,
  };
  const mayInclude = vm.approximateCount > 0;
  const approximate = vm.precision === 'approx';

  return (
    <AuthScreen
      step={null}
      onBack={null}
      title={
        <Animated.View style={once}>
          <RevealSummary
            districtCount={vm.exactDistrictCount}
            officeCount={vm.officeCount}
            hidden={!reveal.done}
          />
        </Animated.View>
      }
      offline={false}
      width="reveal"
      half={wide ? map : null}
      above={wide ? null : map}
      action={compact ? null : action}
      footer={compact ? <StepFooter notice={null} footer={{ primary: action }} /> : undefined}
      testID={TEST_IDS.screen}
    >
      <Animated.View style={once}>
        <RevealRows
          rows={vm.rows}
          isShown={(row) => reveal.done || drawn.has(row.id)}
          columns={compact || tight ? 1 : 2}
          t={words}
        />
        {mayInclude || approximate ? (
          <Animated.View style={[AFTER_ROWS, rise]} {...(reveal.done ? {} : HELD)}>
            {mayInclude ? (
              <Text
                role="caption"
                tone="secondary"
                {...(reveal.done ? { testID: TEST_IDS.mayInclude } : {})}
              >
                {t('onboarding:reveal.mayInclude', { count: vm.approximateCount })}
              </Text>
            ) : null}
            {approximate ? (
              <Notice
                kind="info"
                text={t('common:device.location.approximate')}
                {...(reveal.done ? { testID: TEST_IDS.approximate } : {})}
              />
            ) : null}
          </Animated.View>
        ) : null}
      </Animated.View>
    </AuthScreen>
  );
}
