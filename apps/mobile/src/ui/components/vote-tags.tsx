import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Tag } from './tag';

/** One kind of vote: the short words shown and the whole of it, read out in their place. */
export type VoteTag = { label: string; said: string };

const TAGS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x1,
  marginTop: space.x1,
};

/** The kinds of vote a roll call was, side by side under its motion; nothing where there is none. */
export function VoteTags({ tags }: { tags: readonly VoteTag[] }): JSX.Element | null {
  return tags.length === 0 ? null : (
    <View style={TAGS}>
      {tags.map((tag) => (
        <Tag key={tag.label} variant="outline" label={tag.label} said={tag.said} />
      ))}
    </View>
  );
}
