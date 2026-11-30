import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { revealSummaryProps } from '@/features/onboarding/components/present-reveal';
import { RevealMapBox } from '@/features/onboarding/components/reveal-map-box';
import { RevealRows } from '@/features/onboarding/components/reveal-rows';
import { StepFooter } from '@/features/onboarding/components/step-footer';
import type { DistrictRevealViewModel } from '@/features/onboarding/view-models/reveal.types';
import { Notice } from '@/ui/components/notice';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { useFocusOnMount } from '@/ui/focus';
import { useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

const REVEAL_NAMESPACES = ['onboarding', 'common', 'explore'] as const;

const TEST_IDS = {
  screen: 'onboarding.reveal',
  summary: 'onboarding.reveal-summary',
  mayInclude: 'onboarding.reveal-may-include',
  approximate: 'onboarding.reveal-approximate',
  continue: 'onboarding.reveal-continue',
} as const;

const CONTENT: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x6 };
const ROWS: ViewStyle = { marginTop: space.x4 };
const AFTER_ROWS: ViewStyle = { marginTop: space.x4 };

/** One figure of the closing line: the number as it is, in the title's numeral face. */
function Figure({ children }: { children?: ReactNode }): JSX.Element {
  return <Text role="numeralTitle">{children}</Text>;
}

/** The tag the sentence wraps each of its two figures in. */
const FIGURES = { n: <Figure /> };

/**
 * SCR-onboarding-reveal: where the person lives, as districts and offices. The map of the
 * districts, one closing line with the two real numbers, a row for each district, and one button.
 * Everything arrives at once in one short fade; no figure counts up. Drawn by the location step in
 * place of its content: it has no route of its own.
 */
export function OnboardingRevealScreenView({ vm }: { vm: DistrictRevealViewModel }): JSX.Element {
  const { t, i18n } = useTranslation(REVEAL_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  const words = t as unknown as TFunction;
  const layout = useBreakpoint();
  const summaryRef = useRef<TextInstance>(null);
  // A screen reader announces the reveal by its one sentence.
  useFocusOnMount(summaryRef);

  // The box and the rows fade in once, together.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Drawn clear first, so the fade has somewhere to come from.
    const frame = requestAnimationFrame(() => {
      setShown(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const fade = useFade(shown);

  const summary = revealSummaryProps(vm, i18n.language);
  // On a tablet and a desktop the whole column is as wide as a canvas, in the middle of the window.
  const column: ViewStyle | null =
    layout.breakpoint === 'compact'
      ? null
      : { width: '100%', maxWidth: layout.canvasWidth, alignSelf: 'center' };

  return (
    <Screen
      width="column"
      appBar={null}
      testID={TEST_IDS.screen}
      footer={
        <StepFooter
          notice={null}
          footer={{
            primary: {
              label: t('onboarding:reveal.action'),
              onPress: vm.onDone,
              testID: TEST_IDS.continue,
            },
          }}
        />
      }
    >
      <Animated.View style={[CONTENT, column, fade]}>
        <RevealMapBox vm={vm} />
        <Text role="title" heading={1} ref={summaryRef} testID={TEST_IDS.summary}>
          <Trans t={t} i18nKey={summary.i18nKey} values={summary.values} components={FIGURES} />
        </Text>
        <View style={ROWS}>
          <RevealRows rows={vm.rows} t={words} />
        </View>
        {vm.approximateCount > 0 ? (
          <View style={AFTER_ROWS}>
            <Text role="caption" tone="secondary" testID={TEST_IDS.mayInclude}>
              {t('onboarding:reveal.mayInclude', { count: vm.approximateCount })}
            </Text>
          </View>
        ) : null}
        {vm.precision === 'approx' ? (
          <View style={AFTER_ROWS}>
            <Notice
              kind="info"
              text={t('common:device.location.approximate')}
              testID={TEST_IDS.approximate}
            />
          </View>
        ) : null}
      </Animated.View>
    </Screen>
  );
}
