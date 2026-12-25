import { assertNever } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ViewState } from '@/lib/view-state';
import { Button } from '@/ui/components/button';
import type { ButtonProps } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Notice } from '@/ui/components/notice';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { StickyFooter } from '@/ui/components/sticky-footer';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useFocusOnMount } from '@/ui/focus';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { errorText } from './error-text';
import { usePaneReport } from './pane-link';
import { SETTINGS_NAMESPACES } from './settings-translation';
import { useSettingsBack } from './use-settings-back';
import { useSettingsPanes } from './use-settings-panes';

export type SettingsFrameProps<T> = {
  /** The screen's view-model; a plain one is passed as a ready state. */
  state: ViewState<T>;
  /** The app bar's title, which is the screen's heading; null where the content brings its own. */
  title: string | null;
  /** Where the back control leads when there is nothing to go back to. */
  parentHref: string;
  /** What the back control does in place of that. */
  onBack?: (() => void) | undefined;
  /** Default 'column'. */
  width?: 'column' | 'longForm';
  /** The label drawn above the loading rows; null where the screen starts with no group. */
  firstGroup: string | null;
  /** True where the rows have a mark at their start, a person's picture or an icon; default false. */
  marked?: boolean;
  /** The ready content is one list that scrolls itself and fills the screen. Default false. */
  list?: boolean;
  /** The page holds a change that is not saved: the list beside it asks before it opens another. */
  unsaved?: boolean;
  testID: string;
  footer?: (data: T, stale: boolean) => ReactNode;
  children: (data: T, stale: boolean) => ReactNode;
};

/** How many rows stand in for a list that is still loading. */
const LOADING_ROWS = 3;

const CONTENT: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
// A list fills the screen under the bar and brings its own end.
const FILLED: ViewStyle = { flex: 1, minHeight: 0 };
const LIST_CONTENT: ViewStyle = { ...FILLED, paddingTop: space.x4 };
const GROUP_AFTER: ViewStyle = { marginTop: space.x6 };

/** Out of a screen reader's way: every loading row after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

// The page beside the settings list: a card as tall as what it holds, clear of the pane's ends.
const PANE: ViewStyle = { paddingTop: space.x6, paddingBottom: space.x8 };
const PANE_CARD: ViewStyle = { padding: space.x6, borderRadius: radius.card };
// A list scrolls inside its card, so the card is as tall as the pane.
const PANE_FILLED: ViewStyle = { ...PANE, flex: 1, minHeight: 0 };
const PANE_CARD_FILLED: ViewStyle = { ...PANE_CARD, flex: 1, minHeight: 0 };
const PANE_CONTENT: ViewStyle = { marginTop: space.x4 };
const PANE_CONTENT_FILLED: ViewStyle = { ...PANE_CONTENT, flex: 1, minHeight: 0 };
const PANE_FOOT: ViewStyle = { marginTop: space.x6 };

export type SettingsPageProps = {
  /** The page's name: its heading, in the app bar or in the card beside the list. */
  title: string | null;
  onBack: () => void;
  /** Default 'column'. */
  width?: 'column' | 'longForm';
  offline: boolean;
  /** The content is one list that scrolls itself. Default false. */
  fills?: boolean;
  unsaved?: boolean;
  footer: ReactNode;
  testID: string;
  children: ReactNode;
};

/**
 * A settings page. Where it stands alone it is one column under an app bar with a way back, over
 * its foot. Beside the settings list it is one card with the page's title, its content and, at its
 * end, the button that saves it; the list is the way to every other page, so it has no way back.
 * The content has the same views round it in both, so a window that crosses from one to the other
 * keeps what is typed and open in it.
 */
export function SettingsPage({
  title,
  onBack,
  width = 'column',
  offline,
  fills = false,
  unsaved = false,
  footer,
  testID,
  children,
}: SettingsPageProps): JSX.Element {
  const theme = useTheme();
  const inPane = useSettingsPanes() !== null;
  const heading = useRef<TextInstance>(null);
  usePaneReport(heading, unsaved);
  const content = inPane
    ? title === null
      ? null
      : fills
        ? PANE_CONTENT_FILLED
        : PANE_CONTENT
    : fills
      ? LIST_CONTENT
      : CONTENT;
  return (
    <Screen
      width={inPane ? 'full' : width}
      appBar={inPane ? null : { variant: 'screen', title, onBack }}
      offline={offline}
      footer={inPane ? null : footer}
      scroll={!fills}
      testID={testID}
    >
      <View style={inPane ? (fills ? PANE_FILLED : PANE) : fills ? FILLED : null}>
        <View
          style={
            inPane
              ? [
                  fills ? PANE_CARD_FILLED : PANE_CARD,
                  elevationStyle(theme.name, 'card'),
                  { backgroundColor: theme.color.surface },
                ]
              : fills
                ? FILLED
                : null
          }
        >
          {inPane && title !== null ? <PaneTitle target={heading}>{title}</PaneTitle> : null}
          <View style={content}>{children}</View>
          {inPane && footer !== null ? <View style={PANE_FOOT}>{footer}</View> : null}
        </View>
      </View>
    </Screen>
  );
}

/** The heading of a page beside the list, which takes the focus when the page opens. */
function PaneTitle({
  target,
  children,
}: {
  target: RefObject<TextInstance | null>;
  children: string;
}): JSX.Element {
  useFocusOnMount(target);
  return (
    <Text ref={target} role="heading" heading={2} focusTarget>
      {children}
    </Text>
  );
}

/**
 * The frame every settings screen shares: one column under an app bar with a back control, or the
 * card beside the settings list on a wider screen, and the loading, error and offline states drawn
 * the same way on each. While the content is shown from the cache without a connection, the offline
 * line stands above it.
 */
export function SettingsFrame<T>({
  state,
  title,
  parentHref,
  onBack,
  width = 'column',
  firstGroup,
  marked = false,
  list = false,
  unsaved = false,
  testID,
  footer,
  children,
}: SettingsFrameProps<T>): JSX.Element {
  const { t } = useTranslation(SETTINGS_NAMESPACES);
  const leave = useSettingsBack(parentHref);
  const back = onBack ?? leave;
  const panes = useSettingsPanes();
  // Beside the list a state draws no chair.
  const art = panes === null ? 'chair' : 'none';
  // Under an app bar with no title, a full-screen state's sentence is the screen's heading.
  const headingLevel = title === null ? 1 : 2;

  const bodyOf = (): ReactNode => {
    switch (state.status) {
      case 'loading':
        return (
          <>
            {firstGroup === null ? null : <SectionHeader label={firstGroup} level={2} />}
            {Array.from({ length: LOADING_ROWS }, (_row, row) => (
              <View key={row} {...(row === 0 ? {} : QUIET)}>
                <Skeleton shape={marked ? 'row' : 'plainRow'} />
              </View>
            ))}
          </>
        );
      case 'error':
        return (
          <EmptyState
            kind="error"
            art={art}
            headingLevel={headingLevel}
            title={t('common:states.errorTitle')}
            body={errorText(state.code, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: state.onRetry,
              testID: `${testID}-retry`,
            }}
          />
        );
      case 'offline':
        return (
          <EmptyState
            art={art}
            headingLevel={headingLevel}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: state.onRetry,
              testID: `${testID}-retry`,
            }}
          />
        );
      case 'ready':
        return children(state.data, state.stale);
      default:
        return assertNever(state);
    }
  };

  // Only the ready list scrolls itself: every other state is a page like any settings screen's.
  const fills = list && state.status === 'ready';
  const offline = state.status === 'ready' && state.stale;
  const foot =
    state.status === 'ready' && footer !== undefined ? footer(state.data, state.stale) : null;
  return (
    <SettingsPage
      title={title}
      onBack={back}
      width={width}
      offline={offline}
      fills={fills}
      unsaved={unsaved}
      footer={foot}
      testID={testID}
    >
      {bodyOf()}
    </SettingsPage>
  );
}

export type SettingsGroupProps = {
  label: string;
  /** The first group of a screen stands right under the app bar. */
  first?: boolean;
  children: ReactNode;
};

// The card of a group: its rows stand on one raised surface (D-907).
const GROUP_CARD: ViewStyle = {
  borderRadius: radius.card,
  paddingHorizontal: space.x4,
  paddingVertical: space.x1,
};

const UNDER_HEAD: ViewStyle = { marginTop: space.x2 };

/**
 * The card a settings screen's rows stand on. Beside the settings list the page is a card already,
 * so the rows stand on that one.
 */
export function SettingsCard({ children }: { children: ReactNode }): JSX.Element {
  const theme = useTheme();
  if (useSettingsPanes() !== null) {
    return <View>{children}</View>;
  }
  return (
    <View
      style={[
        GROUP_CARD,
        elevationStyle(theme.name, 'raised'),
        { backgroundColor: theme.color.surface },
      ]}
    >
      {children}
    </View>
  );
}

/** A group of a settings screen: its label, then its rows on one card. */
export function SettingsGroup({ label, first = false, children }: SettingsGroupProps): JSX.Element {
  return (
    <View style={first ? null : GROUP_AFTER}>
      <SectionHeader label={label} level={2} />
      <View style={UNDER_HEAD}>
        <SettingsCard>{children}</SettingsCard>
      </View>
    </View>
  );
}

export type SettingsFooterProps = {
  /** What was refused, said above the bar; null while nothing was. */
  error: string | null;
  /** Default 'primary'. 'destructive' draws the button that opens a confirming dialog. */
  variant?: 'primary' | 'destructive';
  button: Pick<ButtonProps, 'label' | 'onPress' | 'disabled' | 'busy' | 'testID'>;
};

// As wide as the screen's column, and in the middle of a wider window with it.
const FOOT_COLUMN: ViewStyle = { width: '100%', maxWidth: size.feedColumn, alignSelf: 'center' };
const FOOT_NOTICE: ViewStyle = { paddingBottom: space.x3 };
// The bar of C-StickyFooter, around a button that C-StickyFooter does not draw.
const BAR: ViewStyle = { zIndex: z.sticky, borderTopWidth: rule.hairline, paddingTop: space.x3 };

// In the card beside the list the button stands at the end of the line, at its own width.
const PANE_LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: space.x4,
};
const PANE_WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/** The foot of the card beside the list: what was refused, then a line and the button at its end. */
export function SettingsPaneFooter({
  line = null,
  error,
  variant = 'primary',
  button,
}: {
  /** What the button will save, said beside it. */
  line?: string | null;
  error: string | null;
  variant?: 'primary' | 'destructive';
  button: SettingsFooterProps['button'] | undefined;
}): JSX.Element {
  return (
    <>
      {error === null ? null : (
        <View style={FOOT_NOTICE}>
          <Notice kind="error" text={error} />
        </View>
      )}
      <View style={PANE_LINE}>
        {line === null ? null : (
          // What is picked changes as the person picks: a screen reader hears each new count.
          <View style={PANE_WORDS} accessibilityLiveRegion="polite" aria-live="polite">
            <Text role="caption" tone="secondary">
              {line}
            </Text>
          </View>
        )}
        {button === undefined ? null : <Button {...button} variant={variant} />}
      </View>
    </>
  );
}

/**
 * The foot of a settings screen that saves by a button: what was refused, then the bar, or in the
 * card beside the list the button alone.
 */
export function SettingsFooter({
  error,
  variant = 'primary',
  button,
}: SettingsFooterProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  if (useSettingsPanes() !== null) {
    return <SettingsPaneFooter error={error} variant={variant} button={button} />;
  }
  return (
    <View style={FOOT_COLUMN}>
      {error === null ? null : (
        <View style={[FOOT_NOTICE, { paddingHorizontal: layout.gutter }]}>
          <Notice kind="error" text={error} />
        </View>
      )}
      {variant === 'primary' ? (
        <StickyFooter primary={button} />
      ) : (
        <View
          style={[
            BAR,
            {
              backgroundColor: theme.color.bg,
              borderTopColor: theme.color.ruleSoft,
              paddingBottom: space.x3 + insets.bottom,
              paddingLeft: layout.gutter + insets.left,
              paddingRight: layout.gutter + insets.right,
            },
          ]}
        >
          <Button {...button} variant="destructive" size="lg" fullWidth={true} />
        </View>
      )}
    </View>
  );
}
