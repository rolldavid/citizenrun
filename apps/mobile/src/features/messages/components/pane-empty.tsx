import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useInboxT } from './inbox-t';

const TOP: ViewStyle = { paddingTop: space.x6 };

/** The right pane with no thread open: one quiet sentence, flush left at the gutter. */
export function MessagesPaneEmpty(): JSX.Element {
  const { t } = useInboxT();
  return (
    <Screen width="full" appBar={null} testID="messages.pane-empty">
      <View style={TOP}>
        <Text role="body" tone="secondary">
          {t('messages:pane.empty')}
        </Text>
      </View>
    </Screen>
  );
}
