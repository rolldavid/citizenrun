import { landingWords } from '@citizenrun/shared/landing';
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/ui/components/button';
import { Lockup } from '@/ui/components/lockup';
import { Text } from '@/ui/components/text';
import { ZipField } from '@/ui/components/zip-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { LandingViewModel } from '../view-models/landing.types';

import { keepEnd } from './keep-end';
import { LANDING_TEST_IDS } from './landing-test-ids';

const BAR: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
const NAV: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const WAYS: ViewStyle = { width: '100%', maxWidth: size.landing.field, gap: space.x3 };

const TITLES = {
  compact: 'displayHeroMedium',
  medium: 'posterMedium',
  expanded: 'posterWide',
} as const;

/** The words of the first screen: the headline, the one claim and the two ways in. */
export function LandingHero({
  vm,
  onEnd,
}: {
  vm: LandingViewModel;
  /** Where the words end, from the top of the page. */
  onEnd: (end: number) => void;
}): JSX.Element {
  const { t } = useTranslation(['landing', 'common']);
  const { breakpoint } = useBreakpoint();
  const insets = useSafeAreaInsets();
  // What is typed stays in memory and goes to the view-model alone.
  const [zip, setZip] = useState('');
  const [isInvalid, setInvalid] = useState(false);
  return (
    <View
      onLayout={(event: LayoutChangeEvent) => {
        onEnd(event.nativeEvent.layout.height);
      }}
      style={{
        paddingTop: insets.top + space.x3,
        paddingHorizontal: size.landing.side[breakpoint],
        gap: breakpoint === 'compact' ? space.x6 : space.x8,
      }}
    >
      <View style={BAR}>
        <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
        <View style={NAV}>
          <Button
            variant="onHero"
            size="sm"
            label={t('landing:nav.signIn')}
            href={vm.signInHref}
            testID={LANDING_TEST_IDS.signIn}
          />
          {breakpoint === 'compact' ? null : (
            <Button
              variant="onHero"
              size="sm"
              label={t('landing:nav.signUp')}
              href={vm.signUpHref}
              testID={LANDING_TEST_IDS.signUp}
            />
          )}
          <Button
            variant="onHero"
            size="sm"
            label={t('landing:nav.explore')}
            onPress={vm.onExplore}
            testID={LANDING_TEST_IDS.navExplore}
          />
        </View>
      </View>
      <View
        style={{
          maxWidth: landingWords[breakpoint],
          gap: breakpoint === 'expanded' ? space.x6 : space.x3,
        }}
      >
        <Text role={TITLES[breakpoint]} tone="onHero" heading={1} even>
          {t('landing:hero.title')}
        </Text>
        <Text role={breakpoint === 'compact' ? 'leadStrong' : 'title'} tone="onHero" even>
          {keepEnd(t('landing:hero.line'))}
        </Text>
      </View>
      <View style={WAYS}>
        <Button
          variant="onHero"
          size="lg"
          fullWidth
          label={t('landing:hero.explore')}
          onPress={vm.onExplore}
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
    </View>
  );
}
