import { assertNever, measurePageMeta, typeRoles } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { ComponentProps, JSX, ReactNode, RefObject } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { HostInstance, ViewInstance, ViewStyle } from 'react-native';

import { ShareMenu } from '@/features/safety';
import { goBack } from '@/lib/navigation';
import { useSharesOpen } from '@/lib/shares-open';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { RowsCard } from '@/ui/components/rows-card';
import { Rule } from '@/ui/components/rule';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { presentMeasure } from '@/ui/present/present-measure';
import type { MeasureTopicPresentation } from '@/ui/present/present-measure';
import { size, space } from '@/ui/tokens';

import { MeasureRollCall } from '../components/measure-roll-call';
import { errorSentence, useRecordWords } from '../components/record-words';
import type { MeasureViewModel } from '../view-models/measure.types';
import type { PublicPageChrome } from '../view-models/public-page.types';
import type { ItemFocus } from '../view-models/shared.types';
import { useMeasureViewModel } from '../view-models/use-measure-view-model';

type ReadyMeasure = Extract<MeasureViewModel, { status: 'ready' }>;

/** The ids of SCR-measures-slug. */
const MEASURE_TEST_IDS = {
  screen: 'measure.screen',
  screenRetry: 'measure.screen-retry',
  share: 'measure.share',
  header: 'measure.header',
  source: 'measure.source',
  versions: 'measure.versions',
  versionText: 'measure.version-text',
  topic: 'measure.topic',
  rollCall: 'measure.roll-call',
  notFound: 'measure.not-found',
  notFoundAction: 'measure.not-found-action',
} as const;

const LOADING_GROUPS = 5;

const PAGE: ViewStyle = {
  alignSelf: 'stretch',
  width: '100%',
  maxWidth: size.officeContent,
  paddingTop: space.x4,
  paddingBottom: space.x12,
};
const BLOCK: ViewStyle = { marginTop: space.x8 };
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const LOADING_GROUP: ViewStyle = { paddingVertical: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const APART: ViewStyle = { marginTop: space.x2 };
const ITEM: ViewStyle = { paddingVertical: space.x3 };
const SOURCE_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const SOURCE_LINE = { role: 'meta', tone: 'secondary' } as const;
const CARDS: ViewStyle = { gap: space.x2 };
const NOTE: ViewStyle = { marginTop: space.x4 };
const VERSION_ROW: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const VERSION_LINE = { role: 'body' } as const;
const LANDING = { tabIndex: -1 } as const;
const LANDING_STYLE: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Tells the public page's chrome that the screen has drawn its content, once. */
function usePublicPageReady(publicPage: PublicPageChrome | null): void {
  const told = useRef(false);
  useEffect(() => {
    if (publicPage === null || told.current) return;
    told.current = true;
    publicPage.onReady();
  }, [publicPage]);
}

/** Moves focus to `ref` once when `active` becomes true with the target mounted. */
function useLandOnce(ref: React.RefObject<HostInstance | null>, active: boolean): void {
  const landed = useRef(false);
  useEffect(() => {
    const target = ref.current;
    if (!active || landed.current || target === null) return;
    landed.current = true;
    const focusable: { focus?: () => void } = target;
    if (typeof focusable.focus === 'function') focusable.focus();
    const info: Partial<Pick<typeof AccessibilityInfo, 'sendAccessibilityEvent'>> =
      AccessibilityInfo;
    if (typeof info.sendAccessibilityEvent === 'function') {
      info.sendAccessibilityEvent(target, 'focus');
    }
  }, [ref, active]);
}

/** The screen's frame under its bar. When ready, the measure's identifier is the level 1 heading. */
function Frame({
  plainTitle = false,
  offline = false,
  onShare = null,
  shareAnchor,
  children,
}: {
  plainTitle?: boolean;
  offline?: boolean;
  onShare?: (() => void) | null;
  /** What the menu of the share icon stands by. */
  shareAnchor?: RefObject<HostInstance | null>;
  children: ReactNode;
}): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.measure.title');
  return (
    <Screen
      width="page"
      offline={offline}
      appBar={{
        variant: 'screen',
        title: plainTitle ? null : title,
        onBack: () => {
          goBack('/');
        },
        ...(plainTitle
          ? {
              center: (
                <Text role="bodyStrong" numberOfLines={1} align="center">
                  {title}
                </Text>
              ),
            }
          : {}),
        ...(onShare === null
          ? {}
          : {
              action: {
                icon: 'share',
                label: t('common:ui.actions.share'),
                onPress: onShare,
                testID: MEASURE_TEST_IDS.share,
              },
              ...(shareAnchor === undefined ? {} : { actionRef: shareAnchor }),
            }),
      }}
      testID={MEASURE_TEST_IDS.screen}
    >
      {children}
    </Screen>
  );
}

/** The page while the measure loads: a title block, then five groups of lines. */
function MeasureLoading(): JSX.Element {
  return (
    <Frame>
      <View style={PAGE}>
        <Skeleton shape="block" height={typeRoles.title.lineHeight} />
        <View {...QUIET}>
          {Array.from({ length: LOADING_GROUPS }, (_each, index) => (
            <View key={index}>
              {index === 0 ? null : <Rule variant="soft" />}
              <View style={LOADING_GROUP}>
                <Skeleton shape="line" lines={3} />
              </View>
            </View>
          ))}
        </View>
      </View>
    </Frame>
  );
}

/** One topic of a measure: its name, and what the measure would do. */
function TopicItem({ topic }: { topic: MeasureTopicPresentation }): JSX.Element {
  return (
    <View style={ITEM} testID={`${MEASURE_TEST_IDS.topic}-${topic.id}`}>
      <Text role="label">{topic.topic}</Text>
      {topic.effect === null ? null : (
        <View style={UNDER}>
          <Text role="body" selectable={true}>
            {topic.effect}
          </Text>
        </View>
      )}
      {topic.mixed === null ? null : (
        <View style={UNDER}>
          <Text role="caption">{topic.mixed}</Text>
        </View>
      )}
    </View>
  );
}

/**
 * The measure page itself: header, the topics it touches, the roll calls with no member list, and
 * its texts. A block with nothing in it is not drawn. No person is named anywhere.
 */
function MeasurePage({ vm }: { vm: ReadyMeasure }): JSX.Element {
  const { t, record } = useRecordWords();
  const { measure, focus, share, shareMenu, publicPage } = vm.data;
  // A bill is no card: its page shares its link, from a menu.
  const sharesOpen = useSharesOpen();
  const shareAnchor = useRef<HostInstance>(null);
  const linkMenu: ComponentProps<typeof ShareMenu>['vm'] = {
    ...shareMenu,
    // A link is prepared within the press: the menu opens with it.
    opening: false,
    extraItems: [],
    onSelect: (id) => {
      if (id === 'shareLink' || id === 'copyLink') shareMenu.onSelect(id);
    },
  };
  usePublicPageReady(publicPage);

  const p = presentMeasure(measure, record);
  const topicsFrame = useRef<ViewInstance>(null);
  const landsOnTopics = focus?.param === 'label' && p.topics.length > 0;
  useLandOnce(topicsFrame, landsOnTopics);

  return (
    <Frame plainTitle={true} offline={vm.stale} onShare={share} shareAnchor={shareAnchor}>
      <View style={PAGE}>
        <View testID={MEASURE_TEST_IDS.header}>
          <Text role="title" heading={1}>
            {p.header.identifier}
          </Text>
          <View style={APART}>
            <Text role="body" selectable={true}>
              {p.header.title}
            </Text>
          </View>
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {p.header.body}
            </Text>
          </View>
          {p.header.session === null ? null : (
            <View style={UNDER}>
              <Text role="caption" tone="secondary">
                {p.header.session}
              </Text>
            </View>
          )}
          {p.header.source === null ? null : (
            <View style={UNDER}>
              <Link
                external={true}
                href={p.header.source.url}
                row={SOURCE_ROW}
                line={SOURCE_LINE}
                testID={MEASURE_TEST_IDS.source}
              >
                {p.header.source.label}
              </Link>
            </View>
          )}
        </View>

        {p.topics.length === 0 ? null : (
          <View
            ref={topicsFrame}
            style={landsOnTopics ? [BLOCK, LANDING_STYLE] : BLOCK}
            {...(landsOnTopics ? LANDING : {})}
          >
            <SectionHeader label={t('record:ui.measure.topics')} level={2} />
            <View style={CARDS}>
              {p.topics.map((topic) => (
                <RowsCard key={topic.id}>
                  <TopicItem topic={topic} />
                </RowsCard>
              ))}
            </View>
          </View>
        )}

        {p.rollCalls.length === 0 ? null : (
          <View style={BLOCK}>
            <SectionHeader label={t('record:ui.measure.rollCalls')} level={2} />
            <View style={CARDS}>
              {p.rollCalls.map((roll, index) => (
                <RowsCard key={roll.id}>
                  <MeasureRollCall
                    {...roll}
                    testID={`${MEASURE_TEST_IDS.rollCall}-${String(index)}`}
                  />
                </RowsCard>
              ))}
            </View>
          </View>
        )}

        {p.versions.length === 0 ? null : (
          <View style={BLOCK} testID={MEASURE_TEST_IDS.versions}>
            <SectionHeader label={t('record:ui.measure.versions')} level={2} />
            {p.versions.map((version) => (
              <Link
                key={version.id}
                external={true}
                href={version.url}
                row={VERSION_ROW}
                line={VERSION_LINE}
                testID={`${MEASURE_TEST_IDS.versionText}-${version.id}`}
              >
                {version.label}
              </Link>
            ))}
          </View>
        )}

        {p.dropped === 0 ? null : (
          <View style={NOTE}>
            <Notice kind="info" text={t('record:ui.newerLines')} />
          </View>
        )}
      </View>
      {sharesOpen ? <ShareMenu vm={linkMenu} anchor={shareAnchor} /> : null}
    </Frame>
  );
}

function MeasureStates({ vm }: { vm: MeasureViewModel }): JSX.Element {
  const { t } = useRecordWords();
  switch (vm.status) {
    case 'loading':
      return <MeasureLoading />;
    case 'notFound':
      return (
        <Frame>
          <View style={STATE}>
            <EmptyState
              kind="empty"
              art="chair"
              title={t('record:ui.notFound.title')}
              action={{
                label: t('profile:empty.explore'),
                href: '/explore',
                testID: MEASURE_TEST_IDS.notFoundAction,
              }}
              testID={MEASURE_TEST_IDS.notFound}
            />
          </View>
        </Frame>
      );
    case 'error':
      return (
        <Frame>
          <View style={STATE}>
            <EmptyState
              kind="error"
              art="chair"
              title={t('common:states.errorTitle')}
              body={errorSentence(vm.code, t)}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: MEASURE_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'offline':
      return (
        <Frame>
          <View style={STATE}>
            <EmptyState
              art="chair"
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{
                label: t('common:ui.retry'),
                onPress: vm.onRetry,
                testID: MEASURE_TEST_IDS.screenRetry,
              }}
            />
          </View>
        </Frame>
      );
    case 'ready':
      return <MeasurePage vm={vm} />;
    default:
      return assertNever(vm);
  }
}

/** SCR-measures-slug: a measure's topics, roll calls and texts, all of its states one visit. */
export function MeasureScreenView({ vm }: { vm: MeasureViewModel }): JSX.Element {
  return (
    <ScreenVisit>
      <MeasureStates vm={vm} />
    </ScreenVisit>
  );
}

export function MeasureScreen(props: { slug: string; focus: ItemFocus }): JSX.Element {
  const { t } = useRecordWords();
  const vm = useMeasureViewModel(props);
  const title =
    vm.status === 'ready'
      ? measurePageMeta(
          { identifier: vm.data.measure.identifier, path: `/measures/${props.slug}` },
          t,
          '',
        ).title
      : t('common:documentTitle', { title: t('record:ui.measure.title') });
  return (
    <>
      <head.Title>{title}</head.Title>
      <MeasureScreenView vm={vm} />
    </>
  );
}
