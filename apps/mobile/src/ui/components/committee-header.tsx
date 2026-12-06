import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Text } from './text';

export type CommitteeHeaderProps = {
  /** The committee's display name. */
  name: string;
  /** The name as filed, worded; null when it equals the display name. */
  asFiled: string | null;
  fecId: string;
  testID: string;
};

const UNDER: ViewStyle = { marginTop: space.x1 };

/**
 * C-CommitteeHeader: the head of a committee's page. The name is the page's level 1 heading, with
 * the name as filed and the FEC id under it, flush left. Words only: no logo, icon, disc or tag
 * stands for a committee, and nothing here follows it.
 */
export function CommitteeHeader({
  name,
  asFiled,
  fecId,
  testID,
}: CommitteeHeaderProps): JSX.Element {
  return (
    <View testID={testID}>
      <Text role="title" heading={1} selectable={true}>
        {name}
      </Text>
      {asFiled === null ? null : (
        <View style={UNDER}>
          <Text role="meta" tone="secondary" selectable={true}>
            {asFiled}
          </Text>
        </View>
      )}
      <View style={UNDER}>
        <Text role="meta" tone="secondary" selectable={true}>
          {fecId}
        </Text>
      </View>
    </View>
  );
}
