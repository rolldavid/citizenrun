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
import { TextField } from '@/ui/components/text-field';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { tagRowValue } from '../present-create';

const FORM: ViewStyle = { gap: space.x4 };
const GROWS: ViewStyle = { flexGrow: 1 };
// It never gives way under this, and the form scrolls instead.
const CAPTION: ViewStyle = { flexGrow: 1, flexShrink: 0, flexBasis: size.captionField };
const AUTHOR: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const TAGS: ViewStyle = { gap: space.x2 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
  paddingHorizontal: space.x2,
};
const CHIPS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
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
function Author({
  author,
  t,
}: {
  author: NonNullable<PostStudioViewModel['studio']['author']>;
  t: TFunction;
}): JSX.Element {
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

/**
 * The words of the post: whose it is, its caption and its tags. In the pane beside a preview the
 * caption takes the height there is to spare. What is typed is the screen's own, and the view-model
 * is told of it only so the draft is kept.
 */
export function StudioDetails({
  vm,
  caption,
  onCaptionChange,
  onOpenTags,
  grow,
  t,
}: {
  vm: PostStudioViewModel;
  caption: string;
  onCaptionChange: (text: string) => void;
  onOpenTags: () => void;
  grow: boolean;
  t: TFunction;
}): JSX.Element {
  const { author } = vm.studio;
  const tags = tagRowValue(vm.tags, t);
  const row = t('post:create.tagRow');
  return (
    <View style={[FORM, grow ? GROWS : null]}>
      {author === null || (author.name === null && author.handle === null) ? null : (
        <Author author={author} t={t} />
      )}
      <View style={grow ? CAPTION : null}>
        <TextField
          kind="multiline"
          label={t('post:create.captionLabel')}
          placeholder={t('post:create.captionPlaceholder')}
          value={caption}
          onChangeText={onCaptionChange}
          maxLength={LIMITS.captionChars}
          showCount={true}
          grow={grow}
          testID="post.caption-field"
        />
      </View>
      <View style={TAGS}>
        <Pressable
          role="button"
          label={tags === null ? row : t('post:studio.tagRowLabel', { row, tags })}
          radius={radius.control}
          onPress={onOpenTags}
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
    </View>
  );
}
