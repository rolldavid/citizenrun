import { layoutSlide, SlideBoxDrawing } from '@citizenrun/cards/slide';
import { LIMITS } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { loadEmojis } from '@citizenrun/shared/slide';
import type {
  EmojiEntry,
  EmojiGroup,
  EmojiGroupId,
  SlideStickerId,
} from '@citizenrun/shared/slide';
import { useEffect, useMemo, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { PostStudioViewModel, TagResult } from '@/features/post/view-models/create.types';
import { useHeldBack } from '@/features/post/view-models/use-held-back';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { ListRow } from '@/ui/components/list-row';
import { Popover } from '@/ui/components/popover';
import { Pressable } from '@/ui/components/pressable';
import { SearchField } from '@/ui/components/search-field';
import { Sheet } from '@/ui/components/sheet';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useSheetDrag } from '@/ui/components/use-sheet-drag';
import type { IconName } from '@/ui/icons';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { presentTagResult } from '../present-create';
import { leadingOf } from '../tag-sheet';
import { usePresentContext } from '../use-post-t';
import { ChoiceGroup } from './choice-group';
import { DRAWN_STICKERS, emojiGroupName, stickerWords } from './studio-words';

const TRAY: ViewStyle = { gap: space.x4 };
const GRID: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x1 };
const LIVING: ViewStyle = { flexDirection: 'row', gap: space.x2 };
const GROW: ViewStyle = { flex: 1, minWidth: 0 };
const CELL: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const TILE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x2,
  minHeight: size.target,
  borderRadius: radius.control,
  borderWidth: rule.hairline,
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
};
const SECTION: ViewStyle = { gap: space.x2 };
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const SKELETONS = ['first', 'second', 'third'] as const;

/** How many emojis stand in a row at least, and how many stickers. */
const EMOJI_ROW = 7;
const STICKER_ROW = 4;

/** One sticker as it will be on the slide, as large as its cell lets it be. */
function StickerDrawing({
  sticker,
  text,
  width,
  height,
}: {
  sticker: SlideStickerId;
  text: string;
  width: number;
  height: number;
}): JSX.Element | null {
  const box = useMemo(() => {
    const alone = { sticker, text, x: 0.5, y: 0.5, scale: 1, rotation: 0 };
    return layoutSlide({ ratio: 'square', background: null, boxes: [alone] }).boxes[0];
  }, [sticker, text]);
  if (box === undefined) return null;
  return <SlideBoxDrawing box={box} unit={Math.min(width / box.width, height / box.height)} />;
}

/** A cell to press, with a sticker in it. */
function Cell({
  label,
  width,
  height,
  onPress,
  children,
  testID,
}: {
  label: string;
  width: number;
  height: number;
  onPress: () => void;
  children: ReactNode;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <Pressable
      role="button"
      label={label}
      radius={radius.tile}
      pressScale="icon"
      haptic="selection"
      onPress={onPress}
      testID={testID}
    >
      {({ hovered }) => (
        <View
          style={[
            CELL,
            { width, height, borderRadius: radius.tile, overflow: 'hidden' },
            hovered ? { backgroundColor: theme.color.well } : null,
          ]}
          pointerEvents="none"
        >
          {children}
        </View>
      )}
    </Pressable>
  );
}

function Emojis({
  entries,
  width,
  onEmoji,
  testID,
}: {
  entries: readonly EmojiEntry[];
  width: number;
  onEmoji: (emoji: string) => void;
  testID: string;
}): JSX.Element {
  const many = Math.max(Math.floor((width + space.x1) / (size.target + space.x1)), EMOJI_ROW);
  const cell = Math.floor((width - (many - 1) * space.x1) / many);
  const drawn = Math.round(cell * 0.7);
  return (
    <View style={GRID} testID={testID}>
      {entries.map(({ emoji, name }) => (
        <Cell
          key={emoji}
          label={name}
          width={cell}
          height={Math.max(cell, size.target)}
          onPress={() => {
            onEmoji(emoji);
          }}
          testID={`${testID}-emoji`}
        >
          <StickerDrawing sticker="emoji" text={emoji} width={drawn} height={drawn} />
        </Cell>
      ))}
    </View>
  );
}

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

type Naming = 'mention' | 'place';

/** The search of the post's tags, for the one sticker that will bring its tag. */
function NameSearch({
  vm,
  naming,
  onBack,
  onDone,
  t,
}: {
  vm: PostStudioViewModel;
  naming: Naming;
  onBack: () => void;
  onDone: () => void;
  t: TFunction;
}): JSX.Element {
  const ctx = usePresentContext();
  const { tagPicker, studio } = vm;
  const [query, setQuery] = useState('');
  const search = (text: string): void => {
    setQuery(text);
    tagPicker.onQueryChange(text);
  };
  const wanted = (result: TagResult): boolean =>
    (result.kind === 'office') === (naming === 'place');
  // Before a name is typed the people the author follows are there to pick from.
  const isAsked = tagPicker.status !== 'idle';
  const results = (isAsked ? tagPicker.results : studio.followed).filter(wanted);
  const title = naming === 'place' ? t('post:studio.placeTitle') : t('post:studio.mentionTitle');
  const asks = naming === 'place' ? t('post:studio.placeSearch') : t('post:studio.mentionSearch');
  const empty =
    tagPicker.status === 'empty' || (tagPicker.status === 'ready' && results.length === 0);
  return (
    <View style={TRAY}>
      <View style={HEAD}>
        <IconButton
          icon="back"
          label={t('common:ui.nav.back')}
          onPress={() => {
            tagPicker.onQueryChange('');
            onBack();
          }}
          testID="post.sticker-back"
        />
        <View style={GROW}>
          <Text role="bodyStrong" heading={3}>
            {title}
          </Text>
        </View>
      </View>
      <SearchField
        label={asks}
        placeholder={asks}
        autoFocus={true}
        value={query}
        onChangeText={search}
        busy={tagPicker.status === 'loading'}
        autoComplete="off"
        testID="post.sticker-name"
      />
      {vm.tags.length >= LIMITS.tagsPerPost ? (
        <Text role="caption" tone="secondary" testID="post.sticker-tag-limit">
          {t('post:tags.limit')}
        </Text>
      ) : null}
      {tagPicker.status === 'loading' ? (
        <View>
          {SKELETONS.map((row) => (
            <Skeleton key={row} shape="row" />
          ))}
        </View>
      ) : null}
      {empty ? (
        <Text role="caption" tone="secondary">
          {t('post:tags.empty')}
        </Text>
      ) : null}
      {(tagPicker.status === 'ready' || !isAsked) && results.length > 0 ? (
        <View>
          {results.map((result) => {
            const row = presentTagResult(result, t, ctx);
            return (
              <ListRow
                key={row.id}
                leading={leadingOf(result)}
                title={row.title}
                {...(row.subtitle === null ? {} : { subtitle: row.subtitle })}
                onPress={() => {
                  if (!studio.onAddTagSticker(row.id)) return;
                  tagPicker.onQueryChange('');
                  onDone();
                }}
                testID={`post.sticker-name-${row.kind}`}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** What there is to put on the slide: the app's stickers, the two that name someone, and emojis. */
function StickerTray({
  vm,
  width,
  onDone,
  t,
}: {
  vm: PostStudioViewModel;
  width: number;
  onDone: () => void;
  t: TFunction;
}): JSX.Element {
  const theme = useTheme();
  const { studio } = vm;
  const [query, setQuery] = useState('');
  // A search that is under way is one for a name.
  const [naming, setNaming] = useState<Naming | null>(() =>
    vm.tagPicker.status === 'idle' ? null : 'mention',
  );
  const [group, setGroup] = useState<EmojiGroupId>('smileys');
  const { emojis, retry } = useEmojis();
  const recent = studio.recentEmojis;
  if (naming !== null) {
    return (
      <NameSearch
        vm={vm}
        naming={naming}
        onBack={() => {
          setNaming(null);
        }}
        onDone={onDone}
        t={t}
      />
    );
  }

  const asked = query.trim().toLowerCase();
  const all = typeof emojis === 'string' ? [] : emojis.flatMap(({ entries }) => entries);
  const known = new Map(all.map((entry) => [entry.emoji, entry]));
  const found = asked === '' ? [] : all.filter(({ words }) => words.includes(asked));
  const drawn = DRAWN_STICKERS.map((id) => ({ id, words: stickerWords(id, t) })).filter(
    ({ words }) => words.toLowerCase().includes(asked),
  );
  const onEmoji = (emoji: string): void => {
    studio.onAddSticker('emoji', emoji);
    onDone();
  };
  const cell = Math.floor((width - (STICKER_ROW - 1) * space.x1) / STICKER_ROW);
  const living: readonly { naming: Naming; icon: IconName; label: string }[] = [
    { naming: 'mention', icon: 'profile', label: t('post:studio.mention') },
    { naming: 'place', icon: 'pin', label: t('post:studio.place') },
  ];
  const groups = typeof emojis === 'string' ? [] : emojis;
  return (
    <View style={TRAY}>
      <SearchField
        label={t('post:studio.stickerSearch')}
        placeholder={t('post:studio.stickerSearch')}
        value={query}
        onChangeText={setQuery}
        autoComplete="off"
        testID="post.sticker-search"
      />
      {asked !== '' ? null : (
        <View style={LIVING}>
          {living.map((one) => (
            <View key={one.naming} style={GROW}>
              <Pressable
                role="button"
                label={one.label}
                radius={radius.control}
                onPress={() => {
                  setNaming(one.naming);
                  if (one.naming === 'mention') studio.onMention();
                }}
                testID={`post.sticker-${one.naming}`}
              >
                <View style={[TILE, { borderColor: theme.color.rule }]}>
                  <Icon name={one.icon} size="small" />
                  <Text role="label">{one.label}</Text>
                </View>
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {drawn.length === 0 ? null : (
        <View style={GRID} testID="post.sticker-drawn">
          {drawn.map(({ id, words }) => (
            <Cell
              key={id}
              label={words}
              width={cell}
              height={size.fontTile}
              onPress={() => {
                studio.onAddSticker(id, words);
                onDone();
              }}
              testID={`post.sticker-${id}`}
            >
              <StickerDrawing
                sticker={id}
                text={words}
                width={cell - 2 * space.x2}
                height={size.fontTile - 2 * space.x2}
              />
            </Cell>
          ))}
        </View>
      )}
      {emojis === 'loading' ? <Skeleton shape="block" height={size.attachmentPreview} /> : null}
      {emojis === 'failed' ? (
        <View style={SECTION}>
          <Text role="caption" tone="secondary">
            {t('post:studio.emojisFailed')}
          </Text>
          <Button
            variant="secondary"
            size="sm"
            label={t('common:ui.retry')}
            onPress={retry}
            testID="post.sticker-retry"
          />
        </View>
      ) : null}
      {found.length === 0 ? null : (
        <Emojis entries={found} width={width} onEmoji={onEmoji} testID="post.sticker-found" />
      )}
      {asked !== '' && found.length === 0 && drawn.length === 0 && typeof emojis !== 'string' ? (
        <Text role="caption" tone="secondary" testID="post.sticker-none">
          {t('post:studio.stickerNone')}
        </Text>
      ) : null}
      {asked !== '' || groups.length === 0 ? null : (
        <>
          {recent.length === 0 ? null : (
            <View style={SECTION}>
              <Text role="label" tone="secondary" heading={3}>
                {t('post:studio.emojiRecent')}
              </Text>
              <Emojis
                entries={recent.map(
                  (emoji) => known.get(emoji) ?? { emoji, name: emoji, words: '' },
                )}
                width={width}
                onEmoji={onEmoji}
                testID="post.sticker-recent"
              />
            </View>
          )}
          <View style={SECTION}>
            <Text role="label" tone="secondary" heading={3}>
              {t('post:studio.emojis')}
            </Text>
            <ChoiceGroup
              label={t('post:studio.emojis')}
              options={groups.map(({ id }) => ({ id, label: emojiGroupName(id, t) }))}
              value={group}
              onChange={setGroup}
              layout="row"
              gap={space.x1}
              testID="post.sticker-group"
              corner={radius.full}
            >
              {(option, selected) => {
                const first = groups.find(({ id }) => id === option.id)?.entries[0]?.emoji ?? '';
                return (
                  <View
                    style={[
                      CELL,
                      { width: size.target, height: size.target, borderRadius: radius.full },
                      selected ? { backgroundColor: theme.color.well } : null,
                    ]}
                  >
                    <StickerDrawing
                      sticker="emoji"
                      text={first}
                      width={size.icon.standard}
                      height={size.icon.standard}
                    />
                  </View>
                );
              }}
            </ChoiceGroup>
            <Emojis
              entries={groups.find(({ id }) => id === group)?.entries ?? []}
              width={width}
              onEmoji={onEmoji}
              testID="post.sticker-emojis"
            />
          </View>
        </>
      )}
    </View>
  );
}

/** The share of a phone's window the stickers take: over them the slide stays, to press and go back. */
const TALL = 0.74;
const SCROLLS: ViewStyle = { flexShrink: 1 };
const FLOATS: ViewStyle = { height: size.studioStartCard };
const PANEL = size.studioStickers;

/** The stickers: a sheet on a phone, and from the medium shell up a panel beside the button. */
export function Stickers({
  vm,
  open,
  onClose,
  anchor,
  phone,
  holdsBack,
  t,
}: {
  vm: PostStudioViewModel;
  open: boolean;
  onClose: () => void;
  anchor: RefObject<ViewInstance | null>;
  phone: boolean;
  /** The system's Back closes them: a dialog has its own way to go back. */
  holdsBack: boolean;
  t: TFunction;
}): JSX.Element {
  const { width, height, gutter } = useBreakpoint();
  const { onQueryChange } = vm.tagPicker;
  // The search for a name ends with them: they open on the stickers again.
  const close = (): void => {
    onQueryChange('');
    onClose();
  };
  useHeldBack(open && holdsBack, close);
  const pull = useSheetDrag({ open, onClose: close });
  const title = t('post:studio.stickers');
  if (phone) {
    return (
      <Sheet open={open} onClose={close} label={title} pull={pull} testID="post.stickers">
        <ScrollView
          style={[SCROLLS, { height: Math.round(height * TALL) }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <StickerTray vm={vm} width={width - 2 * gutter} onDone={close} t={t} />
        </ScrollView>
      </Sheet>
    );
  }
  return (
    <Popover
      open={open}
      onClose={close}
      anchor={anchor}
      placement="above-end"
      width={PANEL}
      padded={false}
      label={title}
      testID="post.stickers"
    >
      <ScrollView
        style={FLOATS}
        contentContainerStyle={{ padding: space.x4 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <StickerTray vm={vm} width={PANEL - 2 * space.x4} onDone={close} t={t} />
      </ScrollView>
    </Popover>
  );
}
