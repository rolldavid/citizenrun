import { assertNever } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PersonLoading } from '@/features/profile/components/person-loading';
import { usePersonPage } from '@/features/profile/components/person-page-loader';
import { PERSON_TEST_IDS } from '@/features/profile/components/person-test-ids';
import { errorSentence, usePersonT } from '@/features/profile/components/use-person-t';
import { useTakeOver } from '@/features/profile/components/use-take-over';
import type { PersonSection } from '@/features/profile/view-models/person-parts';
import type { PersonViewModel } from '@/features/profile/view-models/person.types';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { goBack } from '@/lib/navigation';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { space } from '@/ui/tokens';

const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };

/** Back from a person's page: where the viewer came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/** The page's frame under an app bar with no title: a loading page, or a full-screen state. */
function Frame({ testID, children }: { testID: string; children: ReactNode }): JSX.Element {
  return (
    <Screen
      width="profile"
      appBar={{ variant: 'screen', title: null, onBack: leave }}
      testID={testID}
    >
      {children}
    </Screen>
  );
}

/** A full-screen state of the page: its sentence is the heading. */
function StateFrame({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Frame testID={PERSON_TEST_IDS.screen}>
      <View style={STATE}>{children}</View>
    </Frame>
  );
}

/** SCR-c-slug: a person's page in every state of its view-model, all of them one visit. */
export function PersonScreenView({
  vm,
  section = null,
  discuss = null,
}: {
  vm: PersonViewModel;
  section?: PersonSection | null;
  discuss?: DiscussSlot | null;
}): JSX.Element {
  return (
    <ScreenVisit>
      <PersonStates vm={vm} section={section} discuss={discuss} />
    </ScreenVisit>
  );
}

/** The states themselves, for a screen that is one visit already. */
export function PersonStates({
  vm,
  section,
  discuss,
}: {
  vm: PersonViewModel;
  section: PersonSection | null;
  discuss: DiscussSlot | null;
}): JSX.Element {
  const t = usePersonT();
  // What draws a loaded person arrives on demand, asked for while the person is on the way.
  const page = usePersonPage();
  // The server's #os-hero stays while the loading blocks stand under it, and leaves in the commit
  // that first draws the person, or the sentence that says the page's code could not be fetched.
  useTakeOver(
    vm.status === 'ready' ? vm.data.publicPage : null,
    vm.status === 'ready' && (page.parts !== null || page.failed),
    page.parts === null ? undefined : PERSON_TEST_IDS.screen,
  );
  switch (vm.status) {
    case 'loading':
      return <PersonLoading onBack={leave} />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('profile:notFound.title')}
              action={{
                label: t('profile:notFound.home'),
                href: '/',
                testID: PERSON_TEST_IDS.notFoundAction,
              }}
            />
          </StateFrame>
        );
      }
      return (
        <StateFrame>
          <EmptyState
            kind="error"
            art="chair"
            headingLevel={1}
            title={t('common:states.errorTitle')}
            body={errorSentence(vm.code, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: PERSON_TEST_IDS.retry,
            }}
          />
        </StateFrame>
      );
    case 'offline':
      return (
        <StateFrame>
          <EmptyState
            art="chair"
            headingLevel={1}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: PERSON_TEST_IDS.retry,
            }}
          />
        </StateFrame>
      );
    case 'ready':
      if (page.parts !== null) {
        // Another person's page starts with every part closed.
        return (
          <page.parts.PersonPage
            key={vm.data.person.id}
            vm={vm}
            onBack={leave}
            section={section}
            discuss={discuss}
          />
        );
      }
      // The person has answered before the code that draws the page: the loading blocks stay
      // until it arrives. When it cannot be fetched, the screen says so and offers another try.
      if (page.failed) {
        return (
          <StateFrame>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={t('errors:generic')}
              action={{
                label: t('common:ui.retry'),
                onPress: page.retry,
                testID: PERSON_TEST_IDS.retry,
              }}
            />
          </StateFrame>
        );
      }
      return <PersonLoading onBack={leave} />;
    default:
      return assertNever(vm);
  }
}
