import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { space } from '@/ui/tokens';

import { OFFICE_TEST_IDS } from './office-test-ids';
import type { VoteRow } from '@citizenrun/shared/pages/office-parts';

const LIST: ViewStyle = { gap: space.x4 };

/** Every vote on the office still to come: its day, under what it is. */
export function OfficeVotes({ rows }: { rows: readonly VoteRow[] }): JSX.Element {
  return (
    <View style={LIST} testID={OFFICE_TEST_IDS.votes}>
      {rows.map(({ key, kind, day }) => (
        <View key={key}>
          <Text role="label">{kind}</Text>
          <WordSpace />
          <Text role="body" tone="secondary">
            {day}
          </Text>
        </View>
      ))}
    </View>
  );
}
