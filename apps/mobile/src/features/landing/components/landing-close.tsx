import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { publicPageUrl } from '@/lib/navigation';
import { Button } from '@/ui/components/button';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { Link } from '@/ui/components/link';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { LANDING_TEST_IDS } from './landing-test-ids';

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
  height,
  picture,
  onExplore,
}: {
  /** At least this high: the whole window where the scene ends in it. */
  height: number;
  /** What stands behind the words. */
  picture: ReactNode;
  onExplore: () => void;
}): JSX.Element {
  const { t } = useTranslation('landing');
  const { breakpoint } = useBreakpoint();
  const side = size.landing.side[breakpoint];
  return (
    <>
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="heroBlock" drift={false}>
        {picture}
        <View
          style={[
            CLOSE,
            {
              minHeight: height,
              paddingHorizontal: side,
              paddingTop: space.x12,
              paddingBottom: Math.max(space.x12, height * PICTURE_SHARE),
            },
          ]}
        >
          <Text role={TITLES[breakpoint]} tone="onHero" heading={2} align="center" even>
            {t('close.title')}
          </Text>
          <View style={MIDDLE}>
            <Button
              variant="onHero"
              size="lg"
              label={t('hero.explore')}
              onPress={onExplore}
              testID={LANDING_TEST_IDS.closeExplore}
            />
          </View>
        </View>
      </GradientSurface>
      <View style={[FOOT, { paddingHorizontal: side }]}>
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
