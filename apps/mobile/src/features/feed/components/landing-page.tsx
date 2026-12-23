import { landingPageMeta } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { PublicFooter } from '@/features/nudges';
import type { OfficeEntry } from '@/lib/view-models/common.types';
import { head } from '@/platform/head';
import { List } from '@/ui/components/list';
import { Screen } from '@/ui/components/screen';
import { HeroSourceScope } from '@/ui/transition';

import type { LandingViewModel } from '../view-models/landing.types';
import { useLandingViewModel } from '../view-models/use-landing-view-model';

import { LandingCard } from './landing-card';
import { LandingEnd } from './landing-end';
import { LandingHeader } from './landing-header';

/** The list of a page that carried no sample: the header stands alone, never an invented office. */
const NO_SAMPLE: readonly OfficeEntry[] = [];

function keyOf(entry: OfficeEntry): string {
  return entry.itemKey;
}

function typeOf(): string {
  return 'card';
}

function renderCard(entry: OfficeEntry): JSX.Element {
  return <LandingCard entry={entry} />;
}

/**
 * SCR-landing: what a visitor with no session sees at `/` on the web. A sample of offices drawn as
 * the feed draws them, under one sentence about the product and the way to sign up, with the public
 * footer under it. The data is in the page or it is not, so it has no loading or error state.
 */
export function LandingPageView({ vm }: { vm: LandingViewModel }): JSX.Element {
  const { sample, signUpHref } = vm;
  return (
    <Screen
      width="feed"
      scroll={false}
      appBar={null}
      footer={<PublicFooter chrome={vm.publicPage} testID="public.footer" />}
      testID="landing.screen"
    >
      {/* Each office of the sample opens its public page by MO-card-to-page. */}
      <HeroSourceScope testID="landing.card-hero">
        <List
          items={sample ?? NO_SAMPLE}
          renderItem={renderCard}
          keyOf={keyOf}
          typeOf={typeOf}
          separator="dotted"
          status="end"
          header={
            <LandingHeader
              signUpHref={signUpHref}
              stores={vm.stores}
              showSectionHeader={sample !== null}
            />
          }
          // With no sample the header's button is the one call to sign up.
          end={sample === null ? null : <LandingEnd signUpHref={signUpHref} />}
          testID="landing.list"
        />
      </HeroSourceScope>
    </Screen>
  );
}

/** SCR-landing with its view-model and its title. `next` is the route's raw query parameter. */
export function LandingPage({ next }: { next: string | null }): JSX.Element {
  const { t } = useTranslation('common');
  const vm = useLandingViewModel(next);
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
