import { typeRoles } from '@citizenrun/shared';
import { landingWide } from '@citizenrun/shared/landing';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { publicPageUrl } from '@/lib/navigation';
import { Link } from '@/ui/components/link';
import { OnGradientSurface } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { TextGrow } from '@/ui/components/text-grow';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import type { WideFrame } from '../scene/wide/frame';
import type { LandingWay } from '../view-models/landing.types';

import { closeBy } from './close-by';
import { LandingGround } from './landing-ground';
import { LANDING_TEST_IDS } from './landing-test-ids';
import { sizeOn } from './stage';
import type { Stage } from './stage';
import { useSceneStyle } from './use-scene-style';
import { WayIn } from './way-in';

const CLOSE: ViewStyle = { alignItems: 'center', justifyContent: 'center', gap: space.x8 };
/** The picture at the foot takes this much of a whole window. */
const PICTURE_SHARE = 0.28;
const MIDDLE: ViewStyle = { alignItems: 'center' };
const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  columnGap: space.x8,
  paddingVertical: space.x4,
};
const LINKS: ViewStyle = { flexDirection: 'row', gap: space.x6 };

const TITLES = {
  compact: 'displayHero',
  medium: 'posterMedium',
  expanded: 'posterEnd',
} as const;

/** The last words of the page and its foot. */
export function LandingClose({
  width,
  height,
  picture,
  stage,
  frame,
  isOnScene,
  map,
  onNearExplore,
}: {
  width: number;
  /** At least this high: the whole window where the scene ends in it. */
  height: number;
  /** What stands behind the words. */
  picture: ReactNode;
  /** A wide window's stage; null in every other window. */
  stage: Stage | null;
  frame: SharedValue<WideFrame | null>;
  /** True: the wide scene behind the page has the ground of these words. */
  isOnScene: boolean;
  /** The way into Explore's map. */
  map: LandingWay;
  onNearExplore: () => void;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const theme = useTheme();
  const { breakpoint, fontScale } = useBreakpoint();
  const side = size.landing.side[breakpoint];
  const moved = useSceneStyle(frame, 'end');
  const role = TITLES[breakpoint];
  const words = (
    <Animated.View
      style={[
        CLOSE,
        {
          minHeight: height,
          paddingHorizontal: side,
          paddingTop: isOnScene ? 0 : space.x12,
          paddingBottom: isOnScene ? 0 : Math.max(space.x12, height * PICTURE_SHARE),
        },
        stage === null ? null : { gap: landingWide.end.gap * stage.scale },
        moved,
      ]}
    >
      <TextGrow
        even
        by={
          stage === null
            ? closeBy(width - 2 * side, typeRoles[role].size, fontScale * theme.textScale)
            : sizeOn(stage, landingWide.end.title) / typeRoles[role].size
        }
      >
        <Text role={role} tone="onHero" heading={2} align="center">
          {t('close.title')}
        </Text>
      </TextGrow>
      <WayIn
        way={map}
        onNear={onNearExplore}
        style={MIDDLE}
        size="lg"
        label={t('hero.explore')}
        testID={LANDING_TEST_IDS.closeExplore}
      />
    </Animated.View>
  );
  return (
    <>
      {isOnScene ? (
        <OnGradientSurface>{words}</OnGradientSurface>
      ) : (
        <LandingGround isEnd width={width} isWide={stage !== null}>
          {picture}
          {words}
        </LandingGround>
      )}
      <View style={[FOOT, { paddingHorizontal: side, backgroundColor: theme.color.bg }]}>
        <Text role="caption" tone="secondary">
          {t('example.footer')}
        </Text>
        <View style={LINKS}>
          <Link
            href={publicPageUrl('/privacy')}
            external
            label={t('nav.privacy')}
            testID={LANDING_TEST_IDS.privacy}
          >
            <Text role="caption">{t('nav.privacy')}</Text>
          </Link>
          <Link
            href={publicPageUrl('/terms')}
            external
            label={t('nav.terms')}
            testID={LANDING_TEST_IDS.terms}
          >
            <Text role="caption">{t('nav.terms')}</Text>
          </Link>
        </View>
      </View>
    </>
  );
}
