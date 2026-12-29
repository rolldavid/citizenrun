import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/ui/components/button';
import { GradientSurface } from '@/ui/components/gradient-surface';
import { Lockup } from '@/ui/components/lockup';
import { Text } from '@/ui/components/text';
import { ZipField } from '@/ui/components/zip-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { LandingStep } from '../components/landing-step';
import { LANDING_TEST_IDS } from '../components/landing-test-ids';
import type { LandingViewModel } from '../view-models/landing.types';

const BAR: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
const NAV: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const WORDS: ViewStyle = { maxWidth: size.landing.text, gap: space.x4 };
const WAYS: ViewStyle = { maxWidth: size.landing.field, gap: space.x3 };
const STEPS: ViewStyle = { width: '100%', maxWidth: size.landingMax.base, alignSelf: 'center' };
const CLOSE: ViewStyle = { alignItems: 'center', gap: space.x6, paddingVertical: space.x12 };

/**
 * The start of the site for a person who is not signed in, whole in words: it is what stands before
 * the pictures come, what reduced motion keeps, and what a screen reader hears.
 */
export function LandingScreenView({ vm }: { vm: LandingViewModel }): JSX.Element {
  const { t } = useTranslation(['landing', 'common']);
  const { breakpoint } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const side = size.landing.side[breakpoint];
  // What is typed stays in memory and goes to the view-model alone.
  const [zip, setZip] = useState('');
  const [isInvalid, setInvalid] = useState(false);
  return (
    <ScrollView testID={LANDING_TEST_IDS.screen}>
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="hero">
        <View
          style={{
            paddingTop: insets.top + space.x3,
            paddingHorizontal: side,
            paddingBottom: space.x12,
            gap: space.x8,
          }}
        >
          <View style={BAR}>
            <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
            <View style={NAV}>
              <Button
                variant="secondary"
                size="sm"
                label={t('landing:nav.signIn')}
                href={vm.signInHref}
                testID={LANDING_TEST_IDS.signIn}
              />
              {breakpoint === 'compact' ? null : (
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('landing:nav.signUp')}
                  href={vm.signUpHref}
                  testID={LANDING_TEST_IDS.signUp}
                />
              )}
              <Button
                variant="secondary"
                size="sm"
                label={t('landing:nav.explore')}
                onPress={vm.onExplore}
                testID={LANDING_TEST_IDS.navExplore}
              />
            </View>
          </View>
          <View style={WORDS}>
            <Text role="displayHero" heading={1}>
              {t('landing:hero.title')}
            </Text>
            <Text role="leadStrong">{t('landing:hero.line')}</Text>
          </View>
          <View style={WAYS}>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              label={t('landing:hero.explore')}
              onPress={vm.onExplore}
              testID={LANDING_TEST_IDS.explore}
            />
            <Text role="label">{t('landing:hero.zip')}</Text>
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
      </GradientSurface>
      <View
        style={[STEPS, { paddingHorizontal: side, paddingVertical: space.x12, gap: space.x12 }]}
      >
        {vm.steps.map((id) => (
          <LandingStep key={id} id={id} hasDiscussions={vm.hasDiscussions} />
        ))}
      </View>
      <GradientSurface gradient="hero" glows={['coral', 'sky']} radius="heroBlock">
        <View style={[CLOSE, { paddingHorizontal: side }]}>
          <Text role="displayHero" heading={2} align="center">
            {t('landing:close.title')}
          </Text>
          <Button
            variant="secondary"
            size="lg"
            label={t('landing:hero.explore')}
            onPress={vm.onExplore}
            testID={LANDING_TEST_IDS.closeExplore}
          />
        </View>
      </GradientSurface>
    </ScrollView>
  );
}
