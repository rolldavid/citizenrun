import { assertNever } from '@citizenrun/shared';
import type { OfficeSectionAddress } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';

import { OfficeDocumentTitle } from '@/features/office/components/office-document-title';
import { OfficeLoading } from '@/features/office/components/office-loading';
import { useOfficePage } from '@/features/office/components/office-page-loader';
import { partBodies } from '@/features/office/components/office-part-bodies-loader';
import { OFFICE_TEST_IDS } from '@/features/office/components/office-test-ids';
import { errorSentence, useOfficeT } from '@/features/office/components/use-office-t';
import { useTakeOver } from '@/features/office/components/use-take-over';
import type { OfficeAnswer, OfficeViewModel } from '@/features/office/view-models/office.types';
import { useOfficeViewModel } from '@/features/office/view-models/use-office-view-model';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { HeroPage, heroKeyFor, useHeroBack } from '@/ui/transition';

export type OfficeScreenProps = {
  slug: string;
  /** The section the address names, which the page opens at; null for its top. */
  section?: OfficeSectionAddress | null;
  /** The way into the office's discussion; null draws nothing and keeps no room. */
  discuss?: DiscussSlot | null;
};

/** Back from the office page: where the person came from, or Home on a direct load. */
function leave(): void {
  goBack('/');
}

/**
 * A full-screen state of the page: in the middle of the space under the app bar, which has no title,
 * for its sentence is the heading.
 */
function StateFrame({
  onBack,
  children,
}: {
  onBack: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <Screen
      width="center"
      appBar={{ variant: 'screen', title: null, onBack }}
      testID={OFFICE_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/**
 * SCR-office-slug: the office page in every state of its view-model, all of them one visit and one
 * page of a card's transition (MO-card-to-page). `slug` is the route's own office; a view drawn on
 * no route of an office, as a fixture is, takes the office it shows.
 */
export function OfficeScreenView({
  vm,
  slug,
  section = null,
  discuss = null,
}: {
  vm: OfficeViewModel | OfficeAnswer;
  slug?: string;
  section?: OfficeSectionAddress | null;
  discuss?: DiscussSlot | null;
}): JSX.Element {
  // Never the path in front: a page kept under another route would read that route's.
  const own =
    slug !== undefined && slug !== '' ? slug : vm.status === 'ready' ? vm.data.office.slug : null;
  const heroKey = own === null ? null : heroKeyFor(`/office/${own}`, 'cardToPage');
  return (
    <ScreenVisit>
      <HeroPage heroKey={heroKey}>
        <OfficeStates vm={vm} heroKey={heroKey} section={section} discuss={discuss} />
      </HeroPage>
    </ScreenVisit>
  );
}

function OfficeStates({
  vm,
  heroKey,
  section,
  discuss,
}: {
  vm: OfficeViewModel | OfficeAnswer;
  heroKey: string | null;
  section: OfficeSectionAddress | null;
  discuss: DiscussSlot | null;
}): JSX.Element {
  const { t } = useOfficeT();
  // One back for every state: the transition that opened the page runs first, then the page leaves.
  const back = useHeroBack(heroKey, leave) ?? leave;
  // What draws a loaded office arrives on demand, asked for while the office is on the way.
  const page = useOfficePage();
  // An address that names a part opens the page at it, so what stands in it comes with the page:
  // it is long enough to be moved to the part. One that did not come is said in the part itself.
  const inside = partBodies.useParts(section !== null);
  const parts = section === null || inside.parts !== null || inside.failed ? page.parts : null;
  // The server's #os-hero stays while the loading blocks stand under it, and leaves in the commit
  // that first draws the office, or the sentence that says its code could not be fetched.
  useTakeOver(
    vm.status === 'ready' ? vm.data.publicPage : null,
    vm.status === 'ready' && (parts !== null || page.failed),
    parts === null ? undefined : OFFICE_TEST_IDS.screen,
  );
  switch (vm.status) {
    case 'loading':
      return <OfficeLoading heroKey={heroKey} onBack={back} />;
    case 'error':
      if (vm.code === 'not_found') {
        return (
          <StateFrame onBack={back}>
            <EmptyState
              kind="empty"
              art="chair"
              headingLevel={1}
              title={t('office:notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                variant: 'secondary',
                testID: OFFICE_TEST_IDS.notFoundAction,
              }}
            />
          </StateFrame>
        );
      }
      return (
        <StateFrame onBack={back}>
          <EmptyState
            kind="error"
            art="chair"
            headingLevel={1}
            title={t('common:states.errorTitle')}
            body={errorSentence(vm.code, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: `${OFFICE_TEST_IDS.screen}-retry`,
            }}
          />
        </StateFrame>
      );
    case 'offline':
      return (
        <StateFrame onBack={back}>
          <EmptyState
            art="chair"
            headingLevel={1}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: `${OFFICE_TEST_IDS.screen}-retry`,
            }}
          />
        </StateFrame>
      );
    case 'ready':
      if (parts !== null) {
        return (
          <parts.OfficePage
            vm={vm}
            heroKey={heroKey}
            section={section}
            onBack={back}
            discuss={discuss}
          />
        );
      }
      // The office has answered before the code that draws the page: the loading blocks stay
      // until it arrives. When it cannot be fetched, the screen says so and offers another try.
      if (page.failed) {
        return (
          <StateFrame onBack={back}>
            <EmptyState
              kind="error"
              art="chair"
              headingLevel={1}
              title={t('common:states.errorTitle')}
              body={errorSentence(null, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: page.retry,
                testID: `${OFFICE_TEST_IDS.screen}-retry`,
              }}
            />
          </StateFrame>
        );
      }
      return <OfficeLoading heroKey={heroKey} onBack={back} />;
    default:
      return assertNever(vm);
  }
}

export function OfficeScreen({
  slug,
  section = null,
  discuss = null,
}: OfficeScreenProps): JSX.Element {
  const { t } = useOfficeT();
  const vm = useOfficeViewModel(slug);
  return (
    <>
      {/* One title a status: the title of the office's public page once the office is known. */}
      {vm.status === 'ready' ? (
        <OfficeDocumentTitle office={vm.data.office} />
      ) : (
        <head.Title>{t('common:documentTitle', { title: t('office:documentTitle') })}</head.Title>
      )}
      <OfficeScreenView vm={vm} slug={slug} section={section} discuss={discuss} />
    </>
  );
}
