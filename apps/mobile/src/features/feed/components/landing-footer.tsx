import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { GetAppQrPopover } from '@/features/nudges';
import type { PublicPageChrome } from '@/features/nudges';
import { publicPageUrl } from '@/lib/navigation';
import type { Href } from '@/lib/view-models/common.types';
import { Lockup } from '@/ui/components/lockup';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import type { LandingLayout } from './landing-layout';
import { useLandingText } from './landing-parts';

const WORD: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x3,
};
const LINKS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  // The words of the outer links end where the content ends.
  marginHorizontal: -space.x3,
};
const LEGAL: ViewStyle = { flexDirection: 'row' };
const WHO: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x4,
  rowGap: space.x2,
};

function FooterLink({
  label,
  testID,
  ...way
}: {
  label: string;
  testID: string;
} & ({ href: Href; external?: boolean } | { onPress: () => void })): JSX.Element {
  return (
    <Pressable
      role={'href' in way ? 'link' : 'button'}
      {...way}
      label={label}
      radius={radius.small}
      testID={testID}
    >
      {({ hovered }) => (
        <View style={WORD}>
          <Text role="label" tone={hovered ? 'primary' : 'secondary'}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

/** The foot of the landing: whose page it is, and the pages a visitor may look for. */
export function LandingFooter({
  chrome,
  layout,
  methodLinks,
}: {
  chrome: PublicPageChrome;
  layout: LandingLayout;
  /** "How we count" and the corrections page are open. */
  methodLinks: boolean;
}): JSX.Element {
  const { t } = useLandingText();
  const getApp = useRef<HostInstance>(null);
  const wide = layout.form === 'expanded';
  return (
    <View
      role="contentinfo"
      style={
        wide
          ? {
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: space.x6,
            }
          : { gap: space.x4 }
      }
      testID="landing.footer"
    >
      <View style={WHO}>
        <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
        <Text role="caption" tone="secondary">
          {t('feed:landing.footer')}
        </Text>
      </View>
      <View style={LINKS}>
        {methodLinks ? (
          <>
            <FooterLink
              label={t('common:ui.nav.method')}
              href="/how-we-count"
              testID="landing.footer-method"
            />
            <FooterLink
              label={t('feed:landing.corrections')}
              href="/corrections"
              testID="landing.footer-corrections"
            />
          </>
        ) : null}
        {chrome.onOpenInApp === null ? null : (
          <View ref={getApp}>
            <FooterLink
              label={t('nudges:button')}
              onPress={chrome.onOpenInApp}
              testID="landing.get-app"
            />
          </View>
        )}
        {/* The two stay side by side, so neither is left alone on a line. */}
        <View style={LEGAL}>
          <FooterLink
            label={t('settings:row.terms')}
            href={publicPageUrl('/terms')}
            external={true}
            testID="landing.footer-terms"
          />
          <FooterLink
            label={t('settings:row.privacy')}
            href={publicPageUrl('/privacy')}
            external={true}
            testID="landing.footer-privacy"
          />
        </View>
      </View>
      <GetAppQrPopover state={chrome.qr} anchor={getApp} testID="landing.qr" />
    </View>
  );
}
