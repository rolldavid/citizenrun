import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import type { CommitteeListProps } from '@/ui/present/present-record';
import { space } from '@/ui/tokens';

export type { CommitteeListProps } from '@/ui/present/present-record';

const SEATS: ViewStyle = { marginTop: space.x2, gap: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x1 };

/**
 * C-CommitteeList: the committees a person sits on. One sentence per seat, as it was sent and in
 * the order sent, every one in the same type; under it the committee a subcommittee belongs to.
 * A chair's seat and a member's seat look alike: the role is in the sentence, and no seat carries
 * a tag, a mark or a tint.
 */
export function CommitteeList({ title, seats, testID }: CommitteeListProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="captionStrong">{title}</Text>
      <View role="list" aria-label={title} style={SEATS}>
        {seats.map((seat, index) => (
          <View key={seat.key} role="listitem" testID={`${testID}-seat-${String(index)}`}>
            <Text role="body" selectable={true}>
              {seat.line}
            </Text>
            {seat.parent === null ? null : (
              <View style={UNDER}>
                <Text role="caption" tone="secondary" selectable={true}>
                  {seat.parent}
                </Text>
              </View>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}
