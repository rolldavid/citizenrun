import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PersonAddress } from '@/features/profile/components/person-live';
import { usePersonLive } from '@/features/profile/components/person-live-loader';
import { PersonLoading } from '@/features/profile/components/person-loading';
import { PERSON_TEST_IDS } from '@/features/profile/components/person-test-ids';
import { usePersonT } from '@/features/profile/components/use-person-t';
import { usePersonFirst } from '@/features/profile/view-models/use-person-first';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { goBack } from '@/lib/navigation';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { space } from '@/ui/tokens';

export type PersonScreenProps = {
  slug: string;
  address?: PersonAddress | null;
  /** The way into the person's discussion; null draws nothing and keeps no room. */
  discuss?: DiscussSlot | null;
};

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };

/** Back from a person's page: where the viewer came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/**
 * SCR-c-slug at `/c/<slug>`, and at the addresses of its votes and its money, which open their part
 * and move the page to it. It asks for the person at once, and for the code of the page beside it:
 * until that is here the loading blocks stand, and where it cannot be fetched the screen says so.
 */
export function PersonScreen({
  slug,
  address = null,
  discuss = null,
}: PersonScreenProps): JSX.Element {
  const t = usePersonT();
  const first = usePersonFirst(slug);
  const { parts, failed, retry } = usePersonLive();
  // The sentence is the screen's own: the server's first view leaves for it.
  usePublicHeroRemoval({ tookPageData: true, chromeShown: false, ready: failed });
  return (
    <ScreenVisit>
      {parts === null ? (
        <head.Title>
          {t('common:documentTitle', { title: t('profile:person.documentTitle') })}
        </head.Title>
      ) : null}
      {parts !== null ? (
        <parts.PersonLive slug={slug} first={first} address={address} discuss={discuss} />
      ) : failed ? (
        <Screen
          width="profile"
          appBar={{ variant: 'screen', title: null, onBack: leave }}
          testID={PERSON_TEST_IDS.screen}
        >
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={t('errors:generic')}
              action={{
                label: t('common:ui.retry'),
                onPress: retry,
                testID: PERSON_TEST_IDS.retry,
              }}
            />
          </View>
        </Screen>
      ) : (
        <PersonLoading onBack={leave} />
      )}
    </ScreenVisit>
  );
}
