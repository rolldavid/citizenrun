import { assertNever, recordPageMeta } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { goBack } from '@/lib/navigation';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { PersonRow } from '@/ui/components/person-row';
import { Rule } from '@/ui/components/rule';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

import { errorSentence, useRecordWords } from '../components/report-sheet-host';
import type { PersonRecordViewModel } from '../view-models/person-record.types';
import type { PublicPageChrome } from '../view-models/public-page.types';
import { usePersonRecordViewModel } from '../view-models/use-person-record-view-model';

import { RecordSectionBlock } from './record-section-screen';

type ReadyRecord = Extract<PersonRecordViewModel, { status: 'ready' }>;

/** The ids of SCR-c-slug-record. */
const RECORD_SCREEN_TEST_IDS = {
  screen: 'record.screen',
  screenRetry: 'record.screen-retry',
  person: 'record.person',
  notFound: 'record.not-found',
  notFoundAction: 'record.not-found-action',
} as const;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const RULE: ViewStyle = { paddingVertical: space.x4 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };

/** Out of a screen reader's way: the rule of a page that is still loading. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * Tells the public page's chrome that the screen has drawn its content, once. On this page there
 * is nothing to take away when that happens, so the call changes nothing a reader sees.
 */
function usePublicPageReady(publicPage: PublicPageChrome | null): void {
  const told = useRef(false);
  useEffect(() => {
    if (publicPage === null || told.current) return;
    told.current = true;
    publicPage.onReady();
  }, [publicPage]);
}

/** The screen's frame under its bar. The bar's title is the screen's heading in every state. */
function Frame({
  back,
  offline = false,
  children,
}: {
  /** Where back leads on a direct load. */
  back: string;
  offline?: boolean;
  children: ReactNode;
}): JSX.Element {
  const { t } = useRecordWords();
  return (
    <Screen
      width="page"
      offline={offline}
      appBar={{
        variant: 'screen',
        title: t('record:ui.screen.title'),
        onBack: () => {
          goBack(back);
        },
      }}
      testID={RECORD_SCREEN_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The screen while the person loads: a row in the person's place, then the section's own loading. */
function PersonRecordLoading(): JSX.Element {
  return (
    <Frame back="/">
      <View style={PAGE}>
        <Skeleton shape="row" />
        <View {...QUIET} style={RULE}>
          <Rule variant="strong" />
        </View>
        <RecordSectionBlock model={{ status: 'loading' }} />
      </View>
    </Frame>
  );
}

/**
 * The screen itself: the person, a rule, and the Record section as the person's page draws it.
 * Nothing here asks the reader to do anything for the person: the only ways on are back, the
 * person's page, the rows' own taps and "Report a problem".
 */
function PersonRecordPage({ vm }: { vm: ReadyRecord }): JSX.Element {
  const { person, section, publicPage } = vm.data;
  usePublicPageReady(publicPage);
  return (
    <Frame back={person.href} offline={vm.stale}>
      <View style={PAGE}>
        <PersonRow
          image={person.photo === null ? null : { key: person.photo.key, url: person.photo.url }}
          name={person.name}
          handle={null}
          line={person.line}
          tag={null}
          action={null}
          href={person.href}
          testID={RECORD_SCREEN_TEST_IDS.person}
        />
        <View style={RULE}>
          <Rule variant="strong" />
        </View>
        <RecordSectionBlock model={section} />
      </View>
    </Frame>
  );
}

function PersonRecordStates({ vm }: { vm: PersonRecordViewModel }): JSX.Element {
  const { t } = useRecordWords();
  switch (vm.status) {
    case 'loading':
      return <PersonRecordLoading />;
    case 'notFound':
      return (
        <Frame back="/">
          <View style={STATE}>
            <EmptyState
              kind="empty"
              art="chair"
              title={t('record:ui.notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                testID: RECORD_SCREEN_TEST_IDS.notFoundAction,
              }}
              testID={RECORD_SCREEN_TEST_IDS.notFound}
            />
          </View>
        </Frame>
      );
    case 'error':
      return (
        <Frame back="/">
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: RECORD_SCREEN_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'offline':
      return (
        <Frame back="/">
          <View style={STATE}>
            <EmptyState
              art="chair"
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: RECORD_SCREEN_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready':
      return <PersonRecordPage vm={vm} />;
    default:
      return assertNever(vm);
  }
}

/** SCR-c-slug-record: a person's Record on a screen of its own, all of its states one visit. */
export function PersonRecordScreenView({ vm }: { vm: PersonRecordViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <PersonRecordStates vm={vm} />
    </ScreenVisit>
  );
}

export function PersonRecordScreen(props: { slug: string }): JSX.Element {
  const { t } = useRecordWords();
  const vm = usePersonRecordViewModel(props);
  // The page's own title once the person is known; the title's address is no part of it.
  const title =
    vm.status === 'ready'
      ? recordPageMeta({ name: vm.data.person.name, path: vm.data.person.href }, t, '').title
      : t('common:documentTitle', { title: t('record:ui.screen.title') });
  return (
    <>
      <head.Title>{title}</head.Title>
      <PersonRecordScreenView vm={vm} />
    </>
  );
}
