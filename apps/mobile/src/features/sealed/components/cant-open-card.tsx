import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { CantOpen } from '../view-models/sealed.types';

import { StartOverPress } from './start-over-press';
import { useSealedT } from './use-sealed-t';

// The ground and the edges of the other cards that stand over the chats.
const CARD: ViewStyle = {
  borderRadius: radius.row,
  paddingHorizontal: space.rowPadding,
  paddingTop: space.x2,
};
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const LINE: ViewStyle = { flex: 1, marginRight: space.x3 };
const CLOSE: ViewStyle = { marginLeft: space.x1 };
const LAST: ViewStyle = { alignItems: 'center' };

/** The chats do not open now. Asking anew comes first; what gives the old ones up stands under it. */
export function CantOpenCard({ card }: { card: CantOpen }): JSX.Element {
  const { t } = useSealedT();
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID="sealed.card"
    >
      <View style={ROW}>
        <View style={LINE}>
          <Text role="label">{t('sealed:card.replaced')}</Text>
        </View>
        <Button
          variant="secondary"
          size="sm"
          label={t('common:ui.retry')}
          busy={card.isBusy}
          onPress={card.onAgain}
          testID="sealed.card-again"
        />
        <View style={CLOSE}>
          <IconButton
            variant="plain"
            size="sm"
            icon="close"
            label={t('common:ui.close')}
            onPress={card.onClose}
            testID="sealed.card-close"
          />
        </View>
      </View>
      <View style={LAST}>
        <StartOverPress isHeld={card.isBusy} onPress={card.onStartOver} />
      </View>
    </View>
  );
}
