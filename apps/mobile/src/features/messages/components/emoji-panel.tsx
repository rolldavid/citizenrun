import { loadEmojis } from '@citizenrun/shared';
import type { EmojiEntry, EmojiGroup, EmojiGroupId } from '@citizenrun/shared/slide';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { KeyGroup } from '@/ui/components/key-group';
import type { KeyGroupKey } from '@/ui/components/key-group';
import { Pressable } from '@/ui/components/pressable';
import { SearchField } from '@/ui/components/search-field';
import { Skeleton } from '@/ui/components/skeleton';
import { Tabs } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';
import { useKeepsFocus } from '@/ui/use-keeps-focus';

import { useInboxT } from './inbox-t';

const PANEL: ViewStyle = { flex: 1, minHeight: 0, gap: space.x2, paddingTop: space.x3 };
const SIDES: ViewStyle = { paddingHorizontal: space.x3 };
const REST: ViewStyle = { flex: 1, minHeight: 0, gap: space.x2 };
const SCROLLER: ViewStyle = { flex: 1, minHeight: 0 };
const GRID: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  paddingHorizontal: space.x3,
  paddingBottom: space.x3,
};
const CELL: ViewStyle = { height: size.target, alignItems: 'center', justifyContent: 'center' };
const STATE: ViewStyle = { gap: space.x2, alignItems: 'flex-start' };

type Loaded = readonly EmojiGroup[] | 'loading' | 'failed';

function useEmojis(): { emojis: Loaded; retry: () => void } {
  const [emojis, setEmojis] = useState<Loaded>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    loadEmojis().then(
      (groups) => {
        if (live) setEmojis(groups);
      },
      () => {
        if (live) setEmojis('failed');
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  return {
    emojis,
    retry: () => {
      setEmojis('loading');
      setAttempt((count) => count + 1);
    },
  };
}

/** The cell a key leads to from the one at `from`, in rows of `across`; null for a key that moves nothing. */
export function cellAfterKey(
  key: string,
  from: number,
  count: number,
  across: number,
): number | null {
  const steps: Readonly<Record<string, number>> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: across,
    ArrowUp: -across,
    Home: -from,
    End: count - 1 - from,
  };
  const step = steps[key];
  if (step === undefined || count === 0) return null;
  const next = from + step;
  return next < 0 || next >= count ? from : next;
}

/** The emojis of one group or of a search, as one stop of the Tab key with arrows inside it. */
function Grid({
  entries,
  width,
  label,
  onPick,
}: {
  entries: readonly EmojiEntry[];
  /** The room across, measured once for every group, so another group is there at once. */
  width: number;
  label: string;
  onPick: (emoji: string) => void;
}): JSX.Element {
  const cells = useRef<(ViewInstance | null)[]>([]);
  const [active, setActive] = useState(0);
  const room = Math.max(width - 2 * space.x3, size.target);
  const across = Math.max(1, Math.floor(room / size.target));
  const stop = Math.min(active, Math.max(0, entries.length - 1));
  const onKeyDown = (event: KeyGroupKey): void => {
    const next = cellAfterKey(event.key, stop, entries.length, across);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
    cells.current[next]?.focus();
  };
  return (
    <ScrollView
      style={SCROLLER}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <KeyGroup role="menu" accessibilityLabel={label} onKeyDown={onKeyDown}>
        <View style={GRID}>
          {entries.map(({ emoji, name }, at) => (
            <View key={emoji} style={{ width: room / across }}>
              <Pressable
                ref={(cell) => {
                  cells.current[at] = cell;
                }}
                role="menuitem"
                label={name}
                radius={radius.tile}
                hover="fill"
                pressScale="icon"
                focusable={at === stop}
                onFocusChange={(focused) => {
                  if (focused) setActive(at);
                }}
                onPress={() => {
                  onPick(emoji);
                }}
                testID="messages.emoji-item"
              >
                <View style={CELL}>
                  <Text role="title" hidden={true}>
                    {emoji}
                  </Text>
                </View>
              </Pressable>
            </View>
          ))}
        </View>
      </KeyGroup>
    </ScrollView>
  );
}

/**
 * The emojis of the message bar: one group at a time, and on a computer a search by name. A press
 * puts one into the message and leaves the panel open, so several go in one after the other, and the
 * focus stays in the field. Escape closes it. A phone's own keyboard has a search of its own.
 */
export function EmojiPanel({
  searches,
  onPick,
  onClose,
}: {
  searches: boolean;
  onPick: (emoji: string) => void;
  onClose: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const { emojis, retry } = useEmojis();
  const [group, setGroup] = useState<EmojiGroupId>('smileys');
  const [query, setQuery] = useState('');
  const [width, setWidth] = useState(0);
  const rest = useKeepsFocus(true);
  const groups = typeof emojis === 'string' ? [] : emojis;
  const names: Record<EmojiGroupId, string> = {
    smileys: t('messages:emoji.group.smileys'),
    hands: t('messages:emoji.group.hands'),
    hearts: t('messages:emoji.group.hearts'),
    civic: t('messages:emoji.group.civic'),
    places: t('messages:emoji.group.places'),
    nature: t('messages:emoji.group.nature'),
    food: t('messages:emoji.group.food'),
    party: t('messages:emoji.group.party'),
  };
  const asked = query.trim().toLowerCase();
  const entries =
    asked === ''
      ? (groups.find(({ id }) => id === group)?.entries ?? [])
      : groups.flatMap((one) => one.entries.filter(({ words }) => words.includes(asked)));
  const label = t('messages:emoji.label');
  return (
    <View
      role="group"
      aria-label={label}
      style={PANEL}
      testID="messages.emoji-panel"
      onKeyDown={(event) => {
        if (event.nativeEvent.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      {searches ? (
        <View style={SIDES}>
          <SearchField
            label={t('messages:emoji.search')}
            placeholder={t('messages:emoji.search')}
            value={query}
            onChangeText={setQuery}
            autoComplete="off"
            onKeyPress={(key) => {
              if (key === 'Escape' && query === '') onClose();
            }}
            testID="messages.emoji-search"
          />
        </View>
      ) : null}
      <View
        ref={rest}
        style={REST}
        onLayout={(event) => {
          setWidth(event.nativeEvent.layout.width);
        }}
      >
        {asked === '' && groups.length > 0 ? (
          <View style={SIDES}>
            <Tabs
              tabs={groups.map(({ id }) => ({ id, label: names[id] }))}
              active={group}
              onChange={(id) => {
                setGroup(id as EmojiGroupId); // the tabs are the groups
              }}
              label={t('messages:emoji.groups')}
              testID="messages.emoji-groups"
            />
          </View>
        ) : null}
        {emojis === 'loading' ? (
          <View style={SIDES}>
            <Skeleton shape="block" height={size.attachmentPreview} />
          </View>
        ) : null}
        {emojis === 'failed' ? (
          <View style={[SIDES, STATE]}>
            <Text role="caption" tone="secondary">
              {t('messages:emoji.failed')}
            </Text>
            <Button
              variant="secondary"
              size="sm"
              label={t('common:ui.retry')}
              onPress={retry}
              testID="messages.emoji-retry"
            />
          </View>
        ) : null}
        {asked !== '' && groups.length > 0 && entries.length === 0 ? (
          <View style={SIDES}>
            <Text role="caption" tone="secondary" testID="messages.emoji-none">
              {t('messages:emoji.none')}
            </Text>
          </View>
        ) : null}
        {entries.length === 0 || width === 0 ? null : (
          // Another group starts at its first emoji.
          <Grid
            key={asked === '' ? group : 'found'}
            entries={entries}
            width={width}
            label={label}
            onPick={onPick}
          />
        )}
      </View>
    </View>
  );
}
