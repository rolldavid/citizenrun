import { useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';

import { StickyFooter } from '@/ui/components/sticky-footer';

import { GetAppQrPopover } from '../components/get-app-qr-popover';
import type { PublicPageChrome } from '../view-models/public-page.types';

export type PublicFooterProps = { chrome: PublicPageChrome };

/**
 * The footer a public page shows a visitor with no session: "Open in app", then "Sign up" across
 * the rest of the row (PC6B-34); "Sign up" alone while no store has the app. It has no close button and shows beside every other prompt; on a
 * desktop "Open in app" opens the QR popover by its own button. A screen passes it as its footer.
 */
export function PublicFooter({ chrome }: PublicFooterProps): JSX.Element {
  const { t } = useTranslation('nudges');
  const openInApp = useRef<HostInstance>(null);
  return (
    <View testID="public.footer">
      <StickyFooter
        primary={{
          label: t('public.signUp'),
          href: chrome.signUpHref,
          testID: 'public.sign-up',
        }}
        {...(chrome.onOpenInApp === null
          ? {}
          : {
              secondary: {
                label: t('public.openInApp'),
                onPress: chrome.onOpenInApp,
                variant: 'secondary',
                testID: 'public.open-in-app',
              },
            })}
        secondaryRef={openInApp}
      />
      <GetAppQrPopover state={chrome.qr} anchor={openInApp} testID="public.qr" />
    </View>
  );
}
