import { useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInstance } from 'react-native';
import Animated from 'react-native-reanimated';

import { Text } from '@/ui/components/text';
import { useFocusOnMount } from '@/ui/focus';
import { motion, useRise } from '@/ui/motion';

import { revealSummaryProps } from './present-reveal';
import { HELD } from './reveal-rows';

export type RevealSummaryProps = { districtCount: number; officeCount: number; hidden: boolean };

export const REVEAL_SUMMARY_TEST_ID = 'onboarding.reveal-summary';

type Figures = Pick<RevealSummaryProps, 'districtCount' | 'officeCount'>;

/** One figure of the closing line: the number as it is, in the title's numeral face. */
function Figure({ children }: { children?: ReactNode }): JSX.Element {
  return <Text role="numeralTitle">{children}</Text>;
}

/** The tag the sentence wraps each of its two figures in. */
const FIGURES = { n: <Figure /> };

/** The sentence with its two real numbers, written once: no figure counts up. */
function Sentence({ districtCount, officeCount }: Figures): JSX.Element {
  const { t, i18n } = useTranslation(['onboarding']);
  // The language the sentence is written in, which is not the device's when that has no catalog:
  // its plural rules pick the sentence.
  const summary = revealSummaryProps(
    { exactDistrictCount: districtCount, officeCount },
    i18n.resolvedLanguage ?? i18n.language,
  );
  return <Trans t={t} i18nKey={summary.i18nKey} values={summary.values} components={FIGURES} />;
}

/** The line as it is read: the screen's one heading, which takes the focus when it is mounted. */
function ShownLine(props: Figures): JSX.Element {
  const ref = useRef<TextInstance>(null);
  // A screen reader announces the reveal by its one sentence.
  useFocusOnMount(ref);
  return (
    <Text role="title" heading={1} ref={ref} testID={REVEAL_SUMMARY_TEST_ID}>
      <Sentence {...props} />
    </Text>
  );
}

/** The line's place before the line: the same sentence, unseen, unread and not to be found. */
function HeldLine(props: Figures): JSX.Element {
  return (
    <View {...HELD}>
      <Text role="title" hidden={true}>
        <Sentence {...props} />
      </Text>
    </View>
  );
}

/**
 * SCR-onboarding-reveal: the closing line, one sentence with the two real numbers. While `hidden`
 * it holds its place so nothing under it moves when it rises into it; it is a heading, takes the
 * focus and can be found only once it is shown.
 */
export function RevealSummary({
  districtCount,
  officeCount,
  hidden,
}: RevealSummaryProps): JSX.Element {
  const rise = useRise(!hidden, motion.distance.riseIncoming, motion.duration.revealStep);
  return (
    <Animated.View style={rise}>
      {hidden ? (
        <HeldLine districtCount={districtCount} officeCount={officeCount} />
      ) : (
        <ShownLine districtCount={districtCount} officeCount={officeCount} />
      )}
    </Animated.View>
  );
}
