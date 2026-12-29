import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type {
  AccessibilityActionEvent,
  LayoutChangeEvent,
  ScrollViewInstance,
  TextInstance,
  ViewInstance,
  ViewProps,
  ViewStyle,
} from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';
import type { LevelId } from '@/ui/tokens';

import { Button } from './button';
import { DeadlineLine } from './deadline-line';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { IssueTile } from './issue-tile';
import { LevelMark } from './level-mark';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { Rule } from './rule';
import { scrollAreaRing, useScrollAreaFocus } from './scroll-area-focus';
import { Skeleton } from './skeleton';
import { Text } from './text';

/** Something that could not be read: the sentence that says so, and the button that reads it again. */
type Retry = { text: string; retry: { label: string; onPress: () => void } };

/** The way to the rows after those shown: "Show more", or after a failure "Try again". */
type More = {
  label: string;
  onPress: () => void;
  /** How many of how many are shown: "20 of 41". */
  shown?: string | null;
  /** The page that was asked for did not come: the sentence that says so, over the button. */
  failed?: string;
};

export type MapPlaceProps = {
  /**
   * The selected place and its count ("1 of 6 offices"); null while it loads. A place whose name is
   * known before its count has a null `countLabel`: a quiet line stands there while the sheet loads.
   */
  place: { title: string; countLabel: string | null } | null;
  offices: readonly {
    id: string;
    illustration: string | null;
    /** The office's lead issue; null draws no issue tile. */
    issueId: string | null;
    /** The lead issue's short name, the label of its tile; the tile is decorative without it. */
    issueName?: string | null;
    title: string;
    /** Place and pay, wrapping as needed; empty draws nothing. */
    line: string;
    /** The win line (D-943, D-948) under `line`, wrapping as needed; null draws nothing. */
    win: string | null;
    /**
     * The closing text, with the flag label at seven days or fewer; null draws no closing line.
     * `inline` sets a text with no flag after `line`, on its line.
     */
    deadline: { flagLabel: string | null; text: string; inline?: boolean } | null;
    /** The office's level of government and its word: draws the level mark and the word under the title. */
    level?: { id: LevelId; label: string };
    href: string;
  }[];
  /** With `offices`: what stands after the last row while there are more; null or left out: none. */
  more?: (More & { busy: boolean }) | null;
  /**
   * The place's offices by level of government (D-1087). With it the sheet draws one group per
   * level in place of `offices`: a head that opens and closes, the group's rows, and the button
   * that shows the rest.
   */
  groups?: readonly {
    level: LevelId;
    /** "County · 7 offices": the head's words, set in capitals. */
    heading: string;
    open: boolean;
    onToggle: () => void;
    /** The rows shown now. */
    offices: MapPlaceProps['offices'];
    /** True while the group's rows load. */
    loading: boolean;
    /** How many rows are on their way, so the group keeps its height as they arrive. Default three. */
    expected?: number;
    /** The rows could not be read: the sentence that says so and the way to try again. */
    failed?: Retry | null;
    /** "Show all 7", "Show more" or "Try again"; null when every row is shown. */
    more: More | null;
  }[];
  /**
   * True for the panel over the side of the wide map: focus moves to its heading as it opens on a
   * place, an icon alone closes it, and it leaves the shadow to the box that holds it.
   */
  focusHeading?: boolean;
  status: 'loading' | 'ready' | 'empty';
  emptyText: string;
  /** With 'empty', when what is missing could not be read: the button under `emptyText` that tries again. */
  retry?: Retry['retry'] | null;
  /** "Confirm with your election office." */
  caution: string;
  /** A sideways swipe of the header, and the header's two accessibility actions. */
  onSwipePlace?: (direction: 'next' | 'previous') => void;
  /** The office under the pointer or holding focus; null when it leaves. */
  onHoverOffice?: (id: string | null) => void;
  /** The visible action that leaves the place: the words of the button. */
  closeLabel: string;
  /**
   * Set when leaving this place goes back to a larger one, which then stands in this same panel:
   * the button's accessible name, with a back arrow in place of the close mark.
   */
  backName?: string | null;
  onClose: () => void;
  /** The sheet was dragged away. Default: as `onClose`. */
  onDismiss?: () => void;
  testID: string;
};
type Office = MapPlaceProps['offices'][number];

/** The rows a loading sheet draws. */
const LOADING_ROWS = [0, 1, 2] as const;

export const FILL: ViewStyle = { flex: 1 };
const HEADER: ViewStyle = { gap: space.x1, paddingVertical: space.x3 };
const HEAD_ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
// The icon that closes the panel stands level with the place's name, its drawing on the panel's edge.
const CLOSE_ICON: ViewStyle = { alignSelf: 'flex-start', marginRight: -space.x2 };
const TITLE: ViewStyle = { flex: 1, minWidth: 0 };

const CLOSE: ViewStyle = { marginLeft: space.x2 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.listRowMin,
  paddingVertical: space.x2,
};
// A row and a level's head stand this far inside the edges, so their fill and their focus ring show whole.
const INSET = space.x2;
const INSIDE: ViewStyle = { paddingHorizontal: INSET };
const LEADING: ViewStyle = { marginRight: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const TAIL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  marginLeft: space.x3,
};
const LEVEL_LINE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1 + space.pip,
  paddingVertical: space.pip,
};
const EMPTY: ViewStyle = { alignItems: 'flex-start', gap: space.x3, paddingVertical: space.x2 };
const GROUP_HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingVertical: space.x2,
};
const GROUP_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const MORE: ViewStyle = { alignItems: 'flex-start', paddingBottom: space.x2 };
const MORE_SAID: ViewStyle = { paddingTop: space.x2 };
// The button's words stand on the panel's own edge: its padding hangs outside.
const MORE_BUTTON: ViewStyle = { marginLeft: -space.x2 };
const CAUTION: ViewStyle = { paddingVertical: space.x3 };
// As high as what it holds, and no higher than its box: the rows scroll from there.
const PANEL: ViewStyle = {
  flexShrink: 1,
  minHeight: 0,
  borderRadius: radius.card,
  overflow: 'hidden',
};
const ROWS: ViewStyle = { flexGrow: 0, flexShrink: 1 };

type HeaderProps = Pick<
  MapPlaceProps,
  'place' | 'onSwipePlace' | 'testID' | 'onClose' | 'closeLabel' | 'backName' | 'focusHeading'
> & {
  gutter: number;
  /** The place's count is on its way. */
  counting: boolean;
};

/** The place and its count. With `onSwipePlace` it carries the two actions a swipe stands for. */
export function Header({
  place,
  onSwipePlace,
  testID,
  gutter,
  closeLabel,
  backName = null,
  onClose,
  focusHeading = false,
  counting,
}: HeaderProps): JSX.Element {
  const { t } = useTranslation('common');
  const heading = useRef<TextInstance>(null);
  const title = place?.title ?? null;
  // The panel opens on a place: focus moves to its name, so a screen reader says where it is.
  useEffect(() => {
    if (focusHeading && title !== null) heading.current?.focus();
  }, [focusHeading, title]);
  const actions =
    onSwipePlace === undefined
      ? {}
      : {
          accessibilityActions: [
            { name: 'nextPlace', label: t('ui.mapSheet.next') },
            { name: 'previousPlace', label: t('ui.mapSheet.previous') },
          ],
          onAccessibilityAction: (event: AccessibilityActionEvent): void => {
            const { actionName } = event.nativeEvent;
            if (actionName === 'nextPlace') {
              onSwipePlace('next');
            } else if (actionName === 'previousPlace') {
              onSwipePlace('previous');
            }
          },
        };
  return (
    <View style={[HEADER, { paddingHorizontal: gutter }]} testID={`${testID}-header`} {...actions}>
      <View style={HEAD_ROW}>
        <View style={TITLE}>
          {place === null ? (
            <Skeleton shape="line" />
          ) : (
            <Text
              ref={heading}
              role="heading"
              heading={2}
              numberOfLines={2}
              focusTarget={focusHeading}
              testID={`${testID}-title`}
            >
              {place.title}
            </Text>
          )}
        </View>
        <View style={focusHeading ? [CLOSE, CLOSE_ICON] : CLOSE}>
          {focusHeading ? (
            <IconButton
              icon={backName === null ? 'close' : 'back'}
              label={backName ?? closeLabel}
              onPress={onClose}
              testID={`${testID}-close`}
            />
          ) : (
            <Button
              icon={backName === null ? 'close' : 'back'}
              size="sm"
              variant="quiet"
              label={closeLabel}
              {...(backName === null ? {} : { accessibilityLabel: backName })}
              onPress={onClose}
              testID={`${testID}-close`}
            />
          )}
        </View>
      </View>
      {/* The count has the whole width: beside the button its sentence would break before its last word. */}
      {place === null ? null : place.countLabel === null ? (
        counting ? (
          <Skeleton shape="line" />
        ) : null
      ) : (
        <Text role="caption" tone="secondary" tabular={true}>
          {place.countLabel}
        </Text>
      )}
    </View>
  );
}

/** What stands between two facts of a row. */
const BETWEEN = ' · ';

/** The row's facts on one line: what it pays, then when filing closes, in the ink of a date a person acts on. */
function Facts({ line, closing }: { line: string; closing: string | null }): JSX.Element | null {
  if (line === '' && closing === null) return null;
  return (
    <Text role="caption" tone="secondary">
      {line}
      {closing === null ? null : (
        <>
          {line === '' ? null : BETWEEN}
          <Text role="caption" tone="primary">
            {closing}
          </Text>
        </>
      )}
    </Text>
  );
}

type RowProps = {
  office: Office;
  gutter: number;
  onHoverOffice: MapPlaceProps['onHoverOffice'];
  testID: string;
  /** A row of a level's group: its tile is the smaller one. */
  grouped?: boolean;
  /** Reaches the row's link, so the first of the rows "Show all" brings can take the focus. */
  linkRef?: Ref<ViewInstance>;
};

/**
 * One office of the place: the row is one link, and what it says is what it prints. The box round
 * it tells the caller when a pointer or the keyboard is on the row, so the map can show its
 * district.
 */
function MapSheetRow({
  office,
  gutter,
  onHoverOffice,
  testID,
  grouped = false,
  linkRef,
}: RowProps): JSX.Element {
  const { deadline } = office;
  const inline = deadline?.inline === true && deadline.flagLabel === null;
  const enter = (): void => {
    onHoverOffice?.(office.id);
  };
  const leave = (): void => {
    onHoverOffice?.(null);
  };
  return (
    <View
      style={INSIDE}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onFocus={enter}
      onBlur={leave}
    >
      <Pressable
        {...(linkRef === undefined ? {} : { ref: linkRef })}
        role="link"
        href={office.href}
        // The row's name is its own text: the title, the line, the win line, the flag, the date.
        label=""
        hover="fill"
        feedback="moveAndFill"
        radius={radius.control}
        ringInside={true}
        testID={`${testID}-${office.id}`}
      >
        {({ hovered, pressed }) => (
          <View style={[ROW, { paddingHorizontal: gutter - INSET }]}>
            <View style={LEADING}>
              <OfficeTile
                illustration={office.illustration}
                size={grouped ? 'md' : 'lg'}
                decorative={true}
              />
            </View>
            <View style={WORDS}>
              <Text role="label">{office.title}</Text>
              {office.level === undefined ? null : (
                // The level's mark and its word: a level is never told by its color alone.
                <View style={LEVEL_LINE}>
                  <LevelMark level={office.level.id} size="row" />
                  <Text role="meta" tone="secondary">
                    {office.level.label}
                  </Text>
                </View>
              )}
              <Facts line={office.line} closing={inline ? deadline.text : null} />
              {office.win === null ? null : (
                // It wraps: a figure is never cut with an ellipsis.
                <Text role="caption" tone="secondary">
                  {office.win}
                </Text>
              )}
              {deadline === null || inline ? null : (
                <DeadlineLine variant="row" text={deadline.text} flagLabel={deadline.flagLabel} />
              )}
            </View>
            <View style={TAIL}>
              {office.issueId === null ? null : (
                <IssueTile
                  issueId={office.issueId}
                  size="tile"
                  keyline={hovered || pressed}
                  {...(office.issueName == null ? {} : { label: office.issueName })}
                />
              )}
              <Icon name="chevronRight" size="medium" tone="secondary" />
            </View>
          </View>
        )}
      </Pressable>
    </View>
  );
}

/**
 * Where the focus goes when "Show more" or "Try again" brings rows: to the first of them, which
 * stands where the button stood. Rows of another place are not brought, however late they come.
 */
function useBrought(offices: readonly Office[]): {
  linkRef: (index: number) => { linkRef?: Ref<ViewInstance> };
  onAsk: () => void;
} {
  const next = useRef<ViewInstance>(null);
  const [asked, setAsked] = useState<{ from: number; after: string } | null>(null);
  // Another list stands here now, or this one in another order: nothing is awaited any more.
  if (asked !== null && offices[asked.from - 1]?.id !== asked.after) setAsked(null);
  const from = asked !== null && offices.length > asked.from ? asked.from : null;
  useEffect(() => {
    if (from !== null) next.current?.focus();
  }, [from]);
  return {
    linkRef: (index) => (index === from ? { linkRef: next } : {}),
    onAsk: () => {
      const last = offices.at(-1);
      setAsked(last === undefined ? null : { from: offices.length, after: last.id });
    },
  };
}

/**
 * After the last row while there are more: how many are shown, what did not load, and the one button
 * that brings the rest or asks for it again. The button stays the same one, so it keeps the focus.
 */
function MoreRow({
  more,
  busy,
  sides,
  name,
  onAsk,
  testID,
}: {
  more: More;
  busy: boolean;
  sides: ViewStyle;
  /** What the button's accessible name adds where more than one stands in the list. */
  name?: string;
  onAsk: () => void;
  testID: string;
}): JSX.Element {
  const { shown = null, failed } = more;
  return (
    <View style={[MORE, sides]}>
      {/* It stands before a failure does, so a screen reader hears the sentence arrive. */}
      <View aria-live="polite">
        {failed === undefined ? null : (
          <View style={MORE_SAID}>
            <Text role="body">{failed}</Text>
          </View>
        )}
      </View>
      {shown === null ? null : (
        <View style={MORE_SAID}>
          <Text role="caption" tone="secondary" tabular={true}>
            {shown}
          </Text>
        </View>
      )}
      <View style={MORE_BUTTON}>
        <Button
          variant="quiet"
          size="sm"
          label={more.label}
          {...(name === undefined ? {} : { accessibilityLabel: `${more.label}, ${name}` })}
          busy={busy}
          onPress={() => {
            onAsk();
            more.onPress();
          }}
          testID={`${testID}-more`}
        />
      </View>
    </View>
  );
}

type Group = NonNullable<MapPlaceProps['groups']>[number];

type GroupProps = {
  group: Group;
  gutter: number;
  onHoverOffice: MapPlaceProps['onHoverOffice'];
  testID: string;
};

/**
 * The offices of one level of government: a head that opens and closes the group (the level's
 * mark, its word and its count), the rows, and the button that shows the rest.
 */
function LevelGroup({ group, gutter, onHoverOffice, testID }: GroupProps): JSX.Element {
  const sides: ViewStyle = { paddingHorizontal: gutter };
  const id = `${testID}-group-${group.level}`;
  const { linkRef, onAsk } = useBrought(group.offices);
  return (
    <View testID={id}>
      <View style={INSIDE}>
        <Pressable
          role="button"
          label={group.heading}
          state={{ expanded: group.open }}
          hover="fill"
          feedback="fill"
          radius={radius.control}
          ringInside={true}
          onPress={group.onToggle}
          testID={`${id}-head`}
        >
          <View style={[GROUP_HEAD, { paddingHorizontal: gutter - INSET }]}>
            <LevelMark level={group.level} size="row" />
            <View style={GROUP_WORDS}>
              <Text role="eyebrow" tone="primary" tabular={true} hidden={true}>
                {group.heading}
              </Text>
            </View>
            <Icon name={group.open ? 'chevronUp' : 'chevronDown'} size="medium" tone="secondary" />
          </View>
        </Pressable>
      </View>
      {group.open ? (
        <>
          {group.failed == null ? null : (
            <View style={[EMPTY, sides]} aria-live="polite">
              <Text role="body">{group.failed.text}</Text>
              <Button
                variant="secondary"
                size="sm"
                label={group.failed.retry.label}
                // Every group's button reads the same: its name says which level it reads again.
                accessibilityLabel={`${group.failed.retry.label}, ${group.heading}`}
                onPress={group.failed.retry.onPress}
                testID={`${id}-retry`}
              />
            </View>
          )}
          {group.loading && group.offices.length === 0
            ? LOADING_ROWS.slice(0, group.expected).map((index) => (
                <View key={index} style={sides}>
                  <Skeleton shape="row" />
                </View>
              ))
            : group.offices.map((office, index) => (
                <MapSheetRow
                  key={office.id}
                  office={office}
                  gutter={gutter}
                  onHoverOffice={onHoverOffice}
                  testID={testID}
                  grouped={true}
                  {...linkRef(index)}
                />
              ))}
          {group.more === null ? null : (
            <MoreRow
              more={group.more}
              busy={group.loading}
              sides={sides}
              name={group.heading}
              onAsk={onAsk}
              testID={id}
            />
          )}
        </>
      ) : null}
      <Rule variant="soft" />
    </View>
  );
}

type ContentProps = Pick<
  MapPlaceProps,
  'offices' | 'more' | 'groups' | 'status' | 'emptyText' | 'retry' | 'testID'
> & {
  onHoverOffice: MapPlaceProps['onHoverOffice'];
  gutter: number;
  /** The caution after the last row; not said where there is none. */
  caution: string;
  /** The height of the first thing under the header, which the peek shows. */
  onFirstHeight?: (height: number) => void;
};

/** Who to confirm with, after the last of the place's offices. */
function Caution({ text, gutter }: { text: string; gutter: number }): JSX.Element {
  return (
    <View style={[CAUTION, { paddingHorizontal: gutter }]}>
      <Text role="caption" tone="secondary">
        {text}
      </Text>
    </View>
  );
}

/** What stands under the header: the rows, the loading rows or the empty line, then the caution. */
export function Content({
  offices,
  more = null,
  groups,
  status,
  emptyText,
  retry = null,
  caution,
  onHoverOffice,
  testID,
  gutter,
  onFirstHeight,
}: ContentProps): JSX.Element {
  const sides: ViewStyle = { paddingHorizontal: gutter };
  const { linkRef, onAsk } = useBrought(offices);
  const first =
    onFirstHeight === undefined
      ? {}
      : {
          testID: `${testID}-first`,
          onLayout: (event: LayoutChangeEvent): void => {
            onFirstHeight(event.nativeEvent.layout.height);
          },
        };
  // With more to come no list is empty, whatever its first page held.
  const none =
    status === 'empty' ||
    (groups === undefined ? offices.length === 0 && more === null : groups.length === 0);
  let list: ReactNode;
  if (status === 'loading') {
    list = LOADING_ROWS.map((index) => (
      <View key={index} style={sides} {...(index === 0 ? first : {})}>
        <Skeleton shape="row" />
      </View>
    ));
  } else if (none) {
    list = (
      <View style={[EMPTY, sides]} {...first}>
        <Text role="body">{emptyText}</Text>
        {retry === null ? null : (
          <Button
            variant="secondary"
            size="sm"
            label={retry.label}
            onPress={retry.onPress}
            testID={`${testID}-retry`}
          />
        )}
      </View>
    );
  } else if (groups !== undefined) {
    list = groups.map((group, index) => (
      <View key={group.level} {...(index === 0 ? first : {})}>
        <LevelGroup group={group} gutter={gutter} onHoverOffice={onHoverOffice} testID={testID} />
      </View>
    ));
  } else {
    list = offices.map((office, index) => (
      <View key={office.id} {...(index === 0 ? first : {})}>
        <MapSheetRow
          office={office}
          gutter={gutter}
          onHoverOffice={onHoverOffice}
          testID={testID}
          {...linkRef(index)}
        />
      </View>
    ));
  }
  return (
    <>
      {list}
      {none || status === 'loading' || more === null || groups !== undefined ? null : (
        <MoreRow more={more} busy={more.busy} sides={sides} onAsk={onAsk} testID={testID} />
      )}
      {/* Said of offices: with none there is nothing to confirm. */}
      {status === 'loading' || none ? null : <Caution text={caution} gutter={gutter} />}
    </>
  );
}

/** Only handle an unmodified Escape from the selection, never from the map or another panel. */
export function dismissal(
  onClose: () => void,
): Pick<ViewProps, 'onAccessibilityEscape' | 'onKeyDown'> {
  return {
    onAccessibilityEscape: onClose,
    onKeyDown: (event) => {
      const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
      if (key !== 'Escape' || altKey || ctrlKey || metaKey || shiftKey) return;
      // The key closes the place and goes no further: what the place lies on, the wide map, stays.
      event.preventDefault();
      event.stopPropagation();
      onClose();
    },
  };
}

/**
 * C-MapPlacePanel: the offices of the place chosen on the map, as a card with no drag. On a desktop
 * it stands beside the map in the results column, or over the side of the wide map. Its head names
 * the place, its rows scroll under it, and after the last one it says who to confirm with. A state, a
 * county, a city or a township lists its offices in one group for each level of government.
 */
export function MapPlacePanel({
  place,
  offices,
  more = null,
  groups,
  focusHeading,
  status,
  emptyText,
  retry = null,
  caution,
  onSwipePlace,
  onHoverOffice,
  closeLabel,
  backName = null,
  onClose,
  testID,
}: MapPlaceProps): JSX.Element {
  const theme = useTheme();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollNode = useCallback(
    (): unknown => scrollRef.current?.getScrollableNode() ?? null,
    [scrollRef],
  );
  // The browser alone makes the rows a stop: only while they hold no control of their own.
  const scrollFocused = useScrollAreaFocus(scrollNode, true, null);
  const side = focusHeading === true;
  return (
    <View
      {...dismissal(onClose)}
      style={[
        PANEL,
        { backgroundColor: theme.color.surface },
        side ? null : elevationStyle(theme.name, 'card'),
      ]}
      testID={testID}
    >
      <Header
        place={place}
        counting={status === 'loading'}
        testID={testID}
        gutter={space.cardPadding}
        {...(onSwipePlace === undefined ? {} : { onSwipePlace })}
        closeLabel={closeLabel}
        backName={backName}
        onClose={onClose}
        {...(focusHeading === undefined ? {} : { focusHeading })}
      />
      <Rule variant="soft" />
      <ScrollView
        ref={scrollRef}
        style={[ROWS, scrollAreaRing(theme, scrollFocused)]}
        nestedScrollEnabled={true}
        showsVerticalScrollIndicator={false}
      >
        <Content
          offices={offices}
          more={more}
          {...(groups === undefined ? {} : { groups })}
          status={status}
          emptyText={emptyText}
          retry={retry}
          caution={caution}
          onHoverOffice={onHoverOffice}
          testID={testID}
          gutter={space.cardPadding}
        />
      </ScrollView>
    </View>
  );
}
