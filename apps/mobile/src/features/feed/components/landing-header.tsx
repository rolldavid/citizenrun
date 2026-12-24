import { MARK_BESIDE_NAME, MarkSvg } from '@citizenrun/cards/shell';
import { BRAND } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';
import { Lockup } from '@/ui/components/lockup';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { LandingViewModel } from '../view-models/landing.types';

import type { LandingLayout } from './landing-layout';

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
const ACTIONS: ViewStyle = {
  flexShrink: 1,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'flex-end',
};
const ACTION: ViewStyle = { alignItems: 'center', justifyContent: 'center' };

/** A way in that is not the main one: its words alone, or with an edge round them. */
function HeaderLink({
  label,
  href,
  outlined,
  small,
  testID,
}: {
  label: string;
  href: Href;
  outlined: boolean;
  small: boolean;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const height = small ? size.buttonSmall : size.button;
  const corner = small ? radius.full : radius.control;
  return (
    <Pressable
      role="link"
      href={href}
      label={label}
      radius={corner}
      {...(small ? { drawn: { width: size.target, height } } : {})}
      testID={testID}
    >
      {({ hovered }) => {
        const tone = hovered ? 'onHeroSecondary' : 'onHero';
        return (
          <View
            style={[
              ACTION,
              {
                minHeight: height,
                paddingHorizontal: small ? space.x3 : space.x4,
                borderRadius: corner,
              },
              outlined ? { borderWidth: rule.control, borderColor: theme.color[tone] } : null,
            ]}
          >
            <Text role={small ? 'label' : 'bodyStrong'} tone={tone}>
              {label}
            </Text>
          </View>
        );
      }}
    </Pressable>
  );
}

/** The mark by itself, in white: where the name has no room beside the actions. */
function MarkAlone(): JSX.Element {
  const theme = useTheme();
  const side = Math.round(size.wordmarkCap.rail * MARK_BESIDE_NAME.side);
  return (
    <View
      style={{ width: side, height: side }}
      accessible={true}
      role="img"
      accessibilityLabel={BRAND.displayName}
    >
      <MarkSvg size={side} fill={theme.color.onHero} />
    </View>
  );
}

export type LandingHeaderProps = Pick<
  LandingViewModel,
  'logInHref' | 'signUpHref' | 'accountHref'
> & {
  layout: LandingLayout;
};

/**
 * The landing's own header, on the hero: the lockup, the ways in and Explore, the one filled button
 * at the far right (D-1091). A phone has room for one way in beside it.
 */
export function LandingHeader({
  logInHref,
  signUpHref,
  accountHref,
  layout,
}: LandingHeaderProps): JSX.Element {
  const { t } = useTranslation(['common', 'feed']);
  const compact = layout.form === 'compact';
  return (
    <View
      role="navigation"
      aria-label={t('common:ui.nav.main')}
      style={[ROW, { minHeight: size.landing.header[compact ? 'compact' : 'wide'] }]}
      testID="landing.header"
    >
      {layout.largeText ? (
        <MarkAlone />
      ) : (
        <Lockup form="full" capHeight={size.wordmarkCap[compact ? 'appBar' : 'rail']} />
      )}
      <View style={[ACTIONS, { gap: compact ? space.x1 : space.x3 }]}>
        {accountHref !== null ? (
          <HeaderLink
            label={t('feed:landing.account')}
            href={accountHref}
            outlined={true}
            small={compact}
            testID="landing.account"
          />
        ) : (
          <>
            <HeaderLink
              label={t('common:ui.visitor.logIn')}
              href={logInHref}
              outlined={false}
              small={compact}
              testID="landing.log-in"
            />
            {compact ? null : (
              <HeaderLink
                label={t('common:ui.visitor.signUp')}
                href={signUpHref}
                outlined={true}
                small={false}
                testID="landing.sign-up"
              />
            )}
          </>
        )}
        <Button
          variant="onHero"
          size={compact ? 'sm' : 'md'}
          label={t('common:ui.nav.explore')}
          href="/explore"
          testID="landing.explore"
        />
      </View>
    </View>
  );
}
