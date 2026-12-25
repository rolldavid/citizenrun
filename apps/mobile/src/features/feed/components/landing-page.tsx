import { landingPageMeta } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useLayoutEffect } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { head } from '@/platform/head';
import { Screen } from '@/ui/components/screen';
import { space } from '@/ui/tokens';

import type { LandingViewModel } from '../view-models/landing.types';
import { useLandingViewModel } from '../view-models/use-landing-view-model';

import { LandingCount } from './landing-count';
import { LandingFooter } from './landing-footer';
import { LandingHero } from './landing-hero';
import { useLandingLayout } from './landing-layout';
import { LandingRace } from './landing-race';
import { LandingSoon, SOON_MIN } from './landing-soon';

const PAGE: ViewStyle = { flex: 1, minWidth: 0 };
const SECTIONS: ViewStyle = { width: '100%', alignSelf: 'center' };

/**
 * SCR-landing: what a visitor with no session sees at `/` on the web. The hero says what the
 * product is and what one office pays, with that office's card and the ZIP field; under it stand the
 * offices whose filing closes soon, the people running, and how the numbers are made. A section with
 * no rows to show is left out, and nothing is drawn in its place. How tall the people are is known
 * only once they are here, so what stands under them is drawn then and is never pushed down.
 */
export function LandingPageView({ vm }: { vm: LandingViewModel }): JSX.Element {
  const layout = useLandingLayout();
  const compact = layout.form === 'compact';
  const above = compact ? space.x8 + space.x2 : space.x12 + space.x2;
  const loading = vm.sample === 'loading';
  return (
    // The hero runs from edge to edge and is there at once, so the page draws its own column.
    <Screen width="split" appBar={null} testID="landing.screen">
      <View style={PAGE}>
        <LandingHero vm={vm} layout={layout} />
        <View
          style={[
            SECTIONS,
            {
              maxWidth: layout.content + 2 * layout.side,
              paddingHorizontal: layout.side,
              paddingBottom: compact ? space.x8 : space.x8 + space.x2,
              paddingTop: compact ? space.x8 : space.x8 + space.x2,
              gap: above,
            },
          ]}
        >
          {loading || vm.soon.length >= SOON_MIN ? (
            <LandingSoon entries={vm.soon} loading={loading} layout={layout} />
          ) : null}
          <LandingRace
            people={vm.people}
            pictures={vm.pictures}
            loading={vm.raceLoading}
            layout={layout}
          />
          {vm.raceLoading ? null : (
            <>
              <LandingCount layout={layout} linked={vm.methodLinks} />
              <LandingFooter chrome={vm.publicPage} layout={layout} methodLinks={vm.methodLinks} />
            </>
          )}
        </View>
      </View>
    </Screen>
  );
}

/** SCR-landing with its view-model and its title. `next` is the route's raw query parameter. */
export function LandingPage({ next }: { next: string | null }): JSX.Element {
  const { t } = useTranslation('common');
  const vm = useLandingViewModel(next);
  const { onReady } = vm.publicPage;
  // The words are drawn from the first commit, so the server's view of them leaves before the
  // browser paints and both change in one frame (PM-links-handoff).
  useLayoutEffect(() => {
    onReady();
  }, [onReady]);
  // The title the server writes for `/`; the title's address and image are no part of it.
  const { title } = landingPageMeta({
    // The typed t accepts catalog keys only; the builder passes each key as a plain string.
    t: t as unknown as TFunction,
    origin: '',
    appStoreId: null,
    image: null,
  });
  return (
    <>
      <head.Title>{title}</head.Title>
      <LandingPageView vm={vm} />
    </>
  );
}
