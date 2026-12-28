import { LIMITS } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ChosenTag, PostStudioViewModel } from '@/features/post/view-models/create.types';
import { Avatar } from '@/ui/components/avatar';
import { WordSpace } from '@/ui/components/fact-row';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { WritingField } from '@/ui/components/writing-field';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { tagRowValue } from '../present-create';

/** The count is shown when no more than this is left. */
const NEAR_LIMIT = 200;

const AUTHOR: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const COUNT: ViewStyle = { alignItems: 'flex-end', marginTop: space.x1 };
const TAGS: ViewStyle = { borderTopWidth: rule.hairline, borderBottomWidth: rule.hairline };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowCompact,
};
const CHIPS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  paddingBottom: space.x4,
};
const CHIP: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  maxWidth: '100%',
  borderRadius: radius.full,
  paddingVertical: space.x1,
  paddingHorizontal: space.x3,
};

/** Whose post it will be. */
export function DetailsAuthor({
  vm,
  t,
}: {
  vm: PostStudioViewModel;
  t: TFunction;
}): JSX.Element | null {
  const { author } = vm.studio;
  if (author === null || (author.name === null && author.handle === null)) return null;
  const { name, handle, avatar } = author;
  const line = handle === null ? null : t('post:studio.postingAs', { handle });
  return (
    <View style={AUTHOR} testID="post.create-author">
      <Avatar
        size="sm"
        image={avatar === null ? null : { key: avatar.key, url: avatar.url }}
        name={name}
        handle={handle}
        decorative={true}
      />
      <View style={WORDS}>
        {name === null ? null : (
          <Text role="label" numberOfLines={1}>
            {name}
          </Text>
        )}
        {line === null ? null : (
          <Text role="caption" tone="secondary" numberOfLines={1}>
            {line}
          </Text>
        )}
      </View>
    </View>
  );
}

/** The caption, written on the ground itself. It counts only when there is little room left. */
export function DetailsCaption({
  value,
  onChange,
  lines,
  t,
}: {
  value: string;
  onChange: (text: string) => void;
  lines: number;
  t: TFunction;
}): JSX.Element {
  const count = value.length;
  const max = LIMITS.captionChars;
  return (
    <View>
      <WritingField
        label={t('post:create.captionLabel')}
        placeholder={t('post:create.captionPlaceholder')}
        value={value}
        onChange={onChange}
        maxLength={max}
        lines={lines}
        autoComplete="off"
        testID="post.caption-field"
      />
      {max - count > NEAR_LIMIT ? null : (
        <View style={COUNT}>
          <Text
            role="meta"
            tone={count >= max ? 'danger' : 'secondary'}
            tabular={true}
            testID="post.caption-count"
          >
            {t('post:studio.charCount', { n: count, max })}
          </Text>
        </View>
      )}
    </View>
  );
}

/** One chosen tag. The picker behind the row above takes it off. */
function ChosenChip({ tag }: { tag: ChosenTag }): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[CHIP, { backgroundColor: theme.color.tintBlue }]}>
      <Text role="meta" tone="onTintBlue" numberOfLines={1}>
        {tag.label}
      </Text>
    </View>
  );
}

/** The row that opens the tag picker, and under it what was chosen. */
export function DetailsTags({
  vm,
  onOpen,
  t,
}: {
  vm: PostStudioViewModel;
  onOpen: () => void;
  t: TFunction;
}): JSX.Element {
  const theme = useTheme();
  const tags = tagRowValue(vm.tags, t);
  const row = t('post:create.tagRow');
  return (
    <View style={[TAGS, { borderColor: theme.color.ruleSoft }]}>
      <Pressable
        role="button"
        label={tags === null ? row : t('post:studio.tagRowLabel', { row, tags })}
        radius={radius.control}
        onPress={onOpen}
        testID="post.tag-row"
      >
        <View style={ROW}>
          <Icon name="tag" size="medium" />
          <View style={WORDS}>
            <Text role="label">{row}</Text>
          </View>
          {tags === null ? null : <WordSpace />}
          {tags === null ? null : (
            <Text role="caption" tone="secondary" tabular={true}>
              {tags}
            </Text>
          )}
          <Icon name="chevronRight" size="small" tone="secondary" />
        </View>
      </Pressable>
      {vm.tags.length === 0 ? null : (
        <View style={CHIPS} testID="post.tags-chosen">
          {vm.tags.map((tag) => (
            <ChosenChip key={tag.id} tag={tag} />
          ))}
        </View>
      )}
    </View>
  );
}
