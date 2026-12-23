import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { Href } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';
import { SectionHeader } from '@/ui/components/section-header';
import { StoreBadges } from '@/ui/components/store-badges';
import { Text } from '@/ui/components/text';
import { Wordmark } from '@/ui/components/wordmark';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import type { LandingViewModel } from '../view-models/landing.types';

const COLUMN: ViewStyle = { paddingBottom: space.x2, gap: space.x4 };
// On a phone the header keeps its own room above; from medium up the screen keeps it above a feed.
const TOP: ViewStyle = { paddingTop: space.x6 };
// With the column's gap, the room that sets the sample apart from the way to sign up.
const SECTION: ViewStyle = { marginTop: space.x4 };
const STORE_TEST_IDS = { apple: 'landing.store-apple', google: 'landing.store-google' };

/**
 * Where the words of the landing page start: the inset of a feed card's header row, so they line up
 * with the cards under them. On a phone a card stands the feed gap inside the screen's edge.
 */
export function useLandingInset(): number {
  const { breakpoint } = useBreakpoint();
  return breakpoint === 'compact' ? space.feedGap + space.cardPadding : space.cardPadding;
}

export type LandingHeaderProps = {
  signUpHref: Href;
  stores: LandingViewModel['stores'];
  /** The label over the sample; left out when the page carried none. */
  showSectionHeader: boolean;
};

/**
 * The top of the landing page: the name on a phone, where no rail carries it, what the product is
 * in one sentence, the way to sign up and the store badges once they exist.
 */
export function LandingHeader({
  signUpHref,
  stores,
  showSectionHeader,
}: LandingHeaderProps): JSX.Element {
  const { t } = useTranslation(['feed', 'nudges']);
  const { breakpoint } = useBreakpoint();
  const inset = useLandingInset();
  const compact = breakpoint === 'compact';
  return (
    <View style={[COLUMN, compact ? TOP : null, { paddingHorizontal: inset }]}>
      {compact ? <Wordmark variant="wordmark" capHeight={size.wordmarkCap.appBar} /> : null}
      <Text role="title" heading={1}>
        {t('feed:landing.title')}
      </Text>
      <Text role="body" tone="secondary">
        {t('feed:landing.body')}
      </Text>
      <Button
        variant="primary"
        label={t('feed:landing.signUp')}
        href={signUpHref}
        fullWidth={compact}
        testID="landing.sign-up"
      />
      <StoreBadges
        layout="row"
        appStoreUrl={stores.appStoreUrl}
        playStoreUrl={stores.playStoreUrl}
        onOpen={stores.onOpen}
        appleLabel={t('nudges:storeBadges.apple')}
        googleLabel={t('nudges:storeBadges.google')}
        testIDs={STORE_TEST_IDS}
      />
      {showSectionHeader ? (
        <View style={SECTION}>
          <SectionHeader label={t('feed:landing.sampleTitle')} />
        </View>
      ) : null}
    </View>
  );
}
