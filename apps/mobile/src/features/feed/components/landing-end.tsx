import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { useLandingInset } from './landing-header';

const COLUMN: ViewStyle = { paddingVertical: space.x6, gap: space.x4 };

/** The end of the landing sample: what signing up adds, and the way to do it. */
export function LandingEnd({ signUpHref }: { signUpHref: Href }): JSX.Element {
  const { t } = useTranslation('feed');
  const { breakpoint } = useBreakpoint();
  const inset = useLandingInset();
  return (
    <View style={[COLUMN, { paddingHorizontal: inset }]}>
      <Text role="body">{t('landing.end')}</Text>
      {/* Its own id: the header's button keeps `landing.sign-up` to itself. */}
      <Button
        variant="primary"
        label={t('landing.signUp')}
        href={signUpHref}
        fullWidth={breakpoint === 'compact'}
        testID="landing.sign-up-end"
      />
    </View>
  );
}
