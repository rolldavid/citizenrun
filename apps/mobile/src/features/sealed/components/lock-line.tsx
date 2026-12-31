import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useSealedT } from './use-sealed-t';

const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/** The small lock and the one sentence that goes with it. */
export function LockLine(): JSX.Element {
  const { t } = useSealedT();
  return (
    <View style={LINE} testID="sealed.lock">
      <Icon name="lock" size="medium" tone="brand" />
      <View style={WORDS}>
        <Text role="bodyStrong">{t('sealed:encrypted')}</Text>
      </View>
    </View>
  );
}
