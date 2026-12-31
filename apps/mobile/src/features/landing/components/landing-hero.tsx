import { BRAND, typeRoles } from '@citizenrun/shared';
import { landingWide, landingWords } from '@citizenrun/shared/landing';
import { keepEnd } from '@citizenrun/shared/pages/keep-end';
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Lockup } from '@/ui/components/lockup';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { TextGrow } from '@/ui/components/text-grow';
import { ZipField } from '@/ui/components/zip-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, wordsFrom } from '@/ui/tokens';
import type { TypeRole } from '@/ui/typography';

import type { Line } from '../scene/quiet';
import type { WideFrame } from '../scene/wide/frame';
import type { LandingViewModel } from '../view-models/landing.types';

import { LANDING_TEST_IDS } from './landing-test-ids';
import { sizeOn } from './stage';
import type { Stage } from './stage';
import { useSceneStyle } from './use-scene-style';
import { WayIn } from './way-in';

const BAR: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignContent: 'center',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
// It gives way in a narrow window, so its ways go on under each other and none is cut off.
const NAV: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: space.x2 };
/** A way in at the top of a wide window. */
const NAV_LINK: ViewStyle = {
  justifyContent: 'center',
  minHeight: size.target,
  paddingHorizontal: space.x4,
  borderRadius: radius.control,
};
/** In a narrow window it is as high as the small button beside it, and its target higher than that. */
const NAV_LINK_SMALL: ViewStyle = {
  justifyContent: 'center',
  minHeight: size.buttonSmall,
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  borderRadius: radius.control,
};
const SMALL_TARGET = { width: size.target, height: size.buttonSmall };
/** Words alone need less room at their sides, and stand closer to the next way in. */
const SMALL_WORDS: ViewStyle = { paddingHorizontal: space.x2 };
const CLOSER: ViewStyle = { marginRight: -space.x1 };
const WAYS: ViewStyle = { width: '100%', maxWidth: size.landing.field, gap: space.x3 };

/** A way in at the top, in words alone or with an edge. */
function NavLink({
  href,
  label,
  hasEdge,
  isSmall,
  testID,
}: {
  href: string;
  label: string;
  hasEdge: boolean;
  isSmall: boolean;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const link = (
    <Link
      href={href}
      variant="bare"
      label={label}
      testID={testID}
      {...(isSmall ? { drawn: SMALL_TARGET } : {})}
    >
      <View
        style={[
          isSmall ? NAV_LINK_SMALL : NAV_LINK,
          hasEdge
            ? { borderWidth: rule.control, borderColor: theme.color.onHero }
            : isSmall
              ? SMALL_WORDS
              : null,
        ]}
      >
        <Text role={isSmall ? 'label' : 'bodyStrong'} tone="onHero">
          {label}
        </Text>
      </View>
    </Link>
  );
  return isSmall && !hasEdge ? <View style={CLOSER}>{link}</View> : link;
}

const TITLES = {
  compact: 'displayHeroMedium',
  medium: 'posterMedium',
  expanded: 'posterWide',
} as const;

/** The words of the first screen: the headline, the one claim and the two ways in. */
export function LandingHero({
  vm,
  stage,
  frame,
  onLine,
  onEnd,
}: {
  vm: LandingViewModel;
  /** A wide window's stage, on which the words have their own places; null in every other window. */
  stage: Stage | null;
  /** Where the wide scene moves the words, while there is one. */
  frame: SharedValue<WideFrame | null>;
  /** Where the small line stands under the first words, and its size. */
  onLine: (line: Line) => void;
  /** Where the words end, from the top of the page. */
  onEnd: (end: number) => void;
}): JSX.Element {
  const { t } = useTranslation(['landing', 'common']);
  const { breakpoint, width } = useBreakpoint();
  const insets = useSafeAreaInsets();
  // What is typed stays in memory and goes to the view-model alone.
  const [zip, setZip] = useState('');
  const [isInvalid, setInvalid] = useState(false);
  const moved = useSceneStyle(frame, 'hero');
  const { hero } = landingWide;
  const side =
    stage === null ? size.landing.side[breakpoint] : stage.left + landingWide.left * stage.scale;
  // A page enlarged past what holds its longest word whole takes the smaller step.
  const titleRole = width < wordsFrom.heroHeadline ? 'display' : TITLES[breakpoint];
  const lineRole = breakpoint === 'compact' ? 'leadStrong' : 'title';
  const grown = (role: TypeRole, at: readonly [number, number]): number =>
    stage === null ? 1 : sizeOn(stage, at) / typeRoles[role].size;
  return (
    <View
      onLayout={(event: LayoutChangeEvent) => {
        onEnd(event.nativeEvent.layout.height);
      }}
      style={{
        paddingTop: insets.top + (stage === null ? space.x3 : 0),
        paddingHorizontal: side,
        gap: stage !== null ? 0 : breakpoint === 'compact' ? space.x6 : space.x8,
      }}
    >
      <View style={[BAR, stage === null ? null : { minHeight: landingWide.header }]}>
        <Lockup
          form={stage === null ? 'fits' : 'full'}
          capHeight={stage === null ? size.wordmarkCap.appBar : landingWide.mark}
        />
        <View style={NAV}>
          <NavLink
            href={vm.signInHref}
            label={t('landing:nav.signIn')}
            hasEdge={false}
            isSmall={stage === null}
            testID={LANDING_TEST_IDS.signIn}
          />
          <NavLink
            href={vm.signUpHref}
            label={t('landing:nav.signUp')}
            hasEdge
            isSmall={stage === null}
            testID={LANDING_TEST_IDS.signUp}
          />
          <WayIn
            way={vm.explore}
            onNear={vm.onNearExplore}
            size={stage === null ? 'sm' : 'md'}
            label={t('landing:nav.explore')}
            testID={LANDING_TEST_IDS.navExplore}
          />
        </View>
      </View>
      <Animated.View
        style={[
          stage === null
            ? { gap: breakpoint === 'compact' ? space.x6 : space.x8 }
            : {
                paddingTop: stage.top + landingWide.top * stage.scale - landingWide.header,
                gap: hero.waysGap * stage.scale,
              },
          moved,
        ]}
      >
        <View
          style={
            stage === null
              ? {
                  maxWidth: landingWords[breakpoint],
                  gap: breakpoint === 'expanded' ? space.x6 : space.x3,
                }
              : { maxWidth: hero.room * stage.scale, gap: hero.lineGap * stage.scale }
          }
        >
          <TextGrow even by={grown(titleRole, hero.title)}>
            <Text role={titleRole} tone="onHero" heading={1}>
              {t('landing:hero.title')}
            </Text>
          </TextGrow>
          <View
            onLayout={({ nativeEvent }: LayoutChangeEvent) => {
              const { y, width, height } = nativeEvent.layout;
              onLine({ y: insets.top + y, width, height });
            }}
            style={stage === null ? null : { maxWidth: hero.lineRoom * stage.scale }}
          >
            <TextGrow even by={grown(lineRole, hero.line)}>
              <Text role={lineRole} tone="onHero">
                {keepEnd(t('landing:hero.line', { appName: BRAND.displayName }))}
              </Text>
            </TextGrow>
          </View>
        </View>
        <View style={[WAYS, stage === null ? null : { maxWidth: landingWide.field }]}>
          <WayIn
            way={vm.map}
            onNear={vm.onNearExplore}
            size="lg"
            fullWidth
            label={t('landing:hero.explore')}
            testID={LANDING_TEST_IDS.explore}
          />
          <Text role="label" tone="onHero">
            {t('landing:hero.zip')}
          </Text>
          <ZipField
            ground="hero"
            label={t('common:ui.zip.label')}
            value={zip}
            onChangeText={(next) => {
              setZip(next);
              setInvalid(false);
            }}
            submitLabel={t('landing:hero.showOffices')}
            onSubmit={() => {
              setInvalid(!vm.onZip(zip));
            }}
            error={isInvalid ? t('common:ui.zip.invalid') : null}
            testID={LANDING_TEST_IDS.zip}
          />
        </View>
      </Animated.View>
    </View>
  );
}
