import { LANDING_PATH } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/ui/components/button';
import { Link } from '@/ui/components/link';
import { Lockup, lockupSize } from '@/ui/components/lockup';
import { useTheme } from '@/ui/theme';
import { rule, size, space, z } from '@/ui/tokens';

import { useBreakpoint } from './use-breakpoint';

export type VisitorBarProps = {
  onSignUp: () => void;
  onLogIn: () => void;
};

const BAR: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
  borderBottomWidth: rule.hairline,
  zIndex: z.sticky,
};
const ACTIONS: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };

/**
 * C-VisitorBar: what a visitor has on a phone in place of the tab bar: the lockup, Sign in and
 * Sign up. It stands over the screens and stays while they scroll.
 */
export function VisitorBar({ onSignUp, onLogIn }: VisitorBarProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  return (
    <View
      role="navigation"
      aria-label={t('ui.nav.main')}
      testID="shell.visitor-bar"
      style={[
        BAR,
        {
          minHeight: size.visitorBar + insets.top,
          paddingTop: insets.top,
          paddingLeft: insets.left + space.x4,
          paddingRight: insets.right + (layout.isNarrow ? space.x2 : space.x3),
          backgroundColor: theme.color.tabBarBg,
          borderBottomColor: theme.color.ruleSoft,
        },
      ]}
    >
      <Link
        href={LANDING_PATH}
        variant="bare"
        label={t('ui.visitor.start')}
        drawn={lockupSize({
          form: layout.isTight ? 'mark' : 'full',
          capHeight: size.wordmarkCap.appBar,
        })}
        testID="shell.visitor-home"
      >
        <Lockup form={layout.isTight ? 'mark' : 'full'} capHeight={size.wordmarkCap.appBar} />
      </Link>
      <View style={ACTIONS}>
        <Button
          variant="quiet"
          size="sm"
          label={t('ui.visitor.logIn')}
          testID="shell.visitor-log-in"
          onPress={onLogIn}
        />
        <Button
          variant="primary"
          size="sm"
          label={t('ui.visitor.signUp')}
          testID="shell.visitor-sign-up"
          onPress={onSignUp}
        />
      </View>
    </View>
  );
}
