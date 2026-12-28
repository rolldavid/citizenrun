import { illustrationFor } from '@citizenrun/cards';
import { LIMITS } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { CreateViewModel, TagResult } from '@/features/post/view-models/create.types';
import { Avatar } from '@/ui/components/avatar';
import { OfficeTile } from '@/ui/components/office-tile';
import { Sheet } from '@/ui/components/sheet';
import { TagPicker } from '@/ui/components/tag-picker';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { presentTagResult } from './present-create';
import { usePostT, usePresentContext } from './use-post-t';

const FULL = ['full'] as const;
const LIMIT: ViewStyle = { marginTop: space.x3 };

/** The picker does nothing more at the limit: the line under it says why. */
function atLimit(): void {
  // The limit line is drawn.
}

/** The picture at the start of a result's row; the row's words name it. */
export function leadingOf(result: TagResult): ReactElement {
  switch (result.kind) {
    case 'office':
      return (
        <OfficeTile
          illustration={illustrationFor(result.office.officeTypeId)}
          // As wide as the round picture of a person, so the words of all rows share one edge.
          size="md"
          decorative={true}
        />
      );
    case 'person': {
      const { photo } = result.person;
      return (
        <Avatar
          size="sm"
          image={photo === null ? null : { key: photo.key, url: photo.url }}
          name={result.person.name}
          handle={null}
          decorative={true}
        />
      );
    }
    case 'user': {
      const { avatar } = result.user;
      return (
        <Avatar
          size="sm"
          image={avatar === null ? null : { key: avatar.key, url: avatar.url }}
          name={result.user.name}
          handle={result.user.handle}
          decorative={true}
        />
      );
    }
  }
}

/**
 * The tag picker of a post: a full sheet on a phone and a small dialog from the medium shell up.
 * What is searched for is the sheet's own and is dropped when it closes; the chosen tags are the
 * view-model's. Once five are chosen, one line under the picker says that is the most.
 */
export function TagSheet({
  vm,
  open,
  onClose,
}: {
  vm: CreateViewModel;
  open: boolean;
  onClose: () => void;
}): JSX.Element {
  const { t } = usePostT();
  const ctx = usePresentContext();
  const [query, setQuery] = useState('');
  const { tagPicker } = vm;

  const search = (value: string): void => {
    setQuery(value);
    tagPicker.onQueryChange(value);
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        search('');
        onClose();
      }}
      title={t('post:tags.title')}
      detents={FULL}
      testID="post.tag-sheet"
    >
      <TagPicker
        query={query}
        onQueryChange={search}
        results={tagPicker.results.map((result) => ({
          ...presentTagResult(result, t, ctx),
          leading: leadingOf(result),
        }))}
        status={tagPicker.status}
        chosen={vm.tags.map((tag) => ({ id: tag.id, label: tag.label }))}
        max={LIMITS.tagsPerPost}
        onToggle={tagPicker.onToggle}
        onLimit={atLimit}
        emptyText={t('post:tags.empty')}
        searchLabel={t('post:tags.search')}
        testID="post.tag-office"
      />
      {vm.tags.length >= LIMITS.tagsPerPost ? (
        <View style={LIMIT}>
          <Text role="caption" tone="secondary" testID="post.tag-limit">
            {t('post:tags.limit')}
          </Text>
        </View>
      ) : null}
    </Sheet>
  );
}
