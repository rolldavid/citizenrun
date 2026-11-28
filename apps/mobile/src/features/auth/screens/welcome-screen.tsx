import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AUTH_NAMESPACES } from '@/features/auth/components/auth-translation';
import { LegalLine } from '@/features/auth/components/legal-line';
import { useTight } from '@/features/auth/components/use-tight';
import { useWelcomeViewModel } from '@/features/auth/view-models/use-welcome-view-model';
import type { WelcomeViewModel } from '@/features/auth/view-models/welcome.types';
import { head } from '@/platform/head';
import { Hero } from '@/ui/components/hero';
import { Screen } from '@/ui/components/screen';
import { StickyFooter } from '@/ui/components/sticky-footer';
import { Wordmark } from '@/ui/components/wordmark';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

// Under the hero, flush left at the gutter.
const LEGAL: ViewStyle = { paddingTop: space.x6, paddingBottom: space.x6 };
// As wide as the column, and in the middle of a wider window with it.
const FOOTER: ViewStyle = { width: '100%', maxWidth: size.feedColumn, alignSelf: 'center' };

/**
 * SCR-welcome: the first screen for someone with no session. It holds no one's content, so it opens
 * on a hero: the name, one sentence and one line on the gradient, then the two policies and one way
 * on, on the page's ground.
 */
export function WelcomeScreenView({ vm }: { vm: WelcomeViewModel }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const tight = useTight();
  const layout = useBreakpoint();
  // On a phone the hero leaves the column's gutters and reaches both edges and the top of the screen.
  const bleed: ViewStyle =
    layout.breakpoint === 'compact' ? { marginHorizontal: -layout.gutter } : {};

  return (
    <Screen
      width="column"
      appBar={null}
      footer={
        <View style={FOOTER}>
          <StickyFooter
            primary={{
              label: t('auth:welcome.start'),
              href: vm.startHref,
              testID: 'auth.welcome-start',
            }}
          />
        </View>
      }
      testID="auth.welcome"
    >
      <View style={bleed}>
        <Hero
          mark={<Wordmark variant="wordmark" capHeight={size.wordmarkCap.splash} tone="onHero" />}
          title={t('auth:welcome.title')}
          // On a tight layout the heading steps down a size (PC6B-14); the hero grows with it.
          titleRole={tight ? 'title' : 'display'}
          lines={[t('auth:welcome.body')]}
          testID="auth.welcome-hero"
        />
      </View>
      <View style={LEGAL}>
        <LegalLine
          i18nKey="auth:welcome.legal"
          links={vm.links}
          testIDs={{ terms: 'auth.welcome-terms', privacy: 'auth.welcome-privacy' }}
        />
      </View>
    </Screen>
  );
}

export function WelcomeScreen({ next }: { next: string | null }): JSX.Element {
  const { t } = useTranslation(AUTH_NAMESPACES);
  const vm = useWelcomeViewModel({ next });
  return (
    <>
      <head.Title>
        {t('common:documentTitle', { title: t('auth:welcome.documentTitle') })}
      </head.Title>
      <WelcomeScreenView vm={vm} />
    </>
  );
}
