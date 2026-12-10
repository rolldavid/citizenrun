import { LIMITS } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { video } from '@/platform/video';
import { AttachmentPreview } from '@/ui/components/attachment-preview';
import { ListRow } from '@/ui/components/list-row';
import { TextField } from '@/ui/components/text-field';
import { space } from '@/ui/tokens';

import { tagRowValue } from './present-create';
import { usePostT } from './use-post-t';

/** The one player of the composer's preview: it never plays, so it never takes a feed's player. */
const PREVIEW_ITEM = 'composer-preview';

const FIELD: ViewStyle = { marginTop: space.x4 };
const PREVIEW: ViewStyle = { paddingTop: space.x4 };
const CENTERED: ViewStyle = { flex: 1, alignItems: 'center', justifyContent: 'center' };

/**
 * A still of what is being posted: the first photo, or the first frame of the video held by a
 * muted player that never starts.
 */
export function DetailsPreview({ vm }: { vm: CreateViewModel }): JSX.Element | null {
  const first = vm.media[0];
  if (first === undefined) {
    return null;
  }
  return (
    <AttachmentPreview
      media={
        first.kind === 'photo'
          ? { kind: 'photo', uri: first.previewUri }
          : {
              kind: 'video',
              surface: (
                <video.Surface
                  itemId={PREVIEW_ITEM}
                  source={{ uri: first.previewUri, cacheKey: PREVIEW_ITEM }}
                  muted={true}
                  playing={false}
                  contentFit="cover"
                  testID="post.details-preview-video"
                />
              ),
            }
      }
      testID="post.details-preview"
    />
  );
}

/** The preview in the middle of the dialog's media pane. */
export function DetailsPane({ vm }: { vm: CreateViewModel }): JSX.Element {
  return (
    <View style={CENTERED}>
      <DetailsPreview vm={vm} />
    </View>
  );
}

/**
 * The details of a post: its caption and the row that opens the tag picker. On a phone the
 * preview stands above them. What is typed is the screen's own, and the view-model is told of it
 * only so the draft is kept.
 */
export function DetailsForm({
  vm,
  caption,
  onCaptionChange,
  onOpenTags,
  withPreview,
}: {
  vm: CreateViewModel;
  caption: string;
  onCaptionChange: (text: string) => void;
  onOpenTags: () => void;
  withPreview: boolean;
}): JSX.Element {
  const { t } = usePostT();
  const tags = tagRowValue(vm.tags, t);
  return (
    <View>
      {withPreview ? (
        <View style={PREVIEW}>
          <DetailsPreview vm={vm} />
        </View>
      ) : null}
      <View style={withPreview ? FIELD : null}>
        <TextField
          kind="multiline"
          label={t('post:create.captionLabel')}
          placeholder={t('post:create.captionPlaceholder')}
          value={caption}
          onChangeText={onCaptionChange}
          maxLength={LIMITS.captionChars}
          showCount={true}
          testID="post.caption-field"
        />
      </View>
      <View style={FIELD}>
        <ListRow
          title={t('post:create.tagRow')}
          trailing={tags === null ? { kind: 'chevron' } : { kind: 'value', text: tags }}
          onPress={onOpenTags}
          testID="post.tag-row"
        />
      </View>
    </View>
  );
}
