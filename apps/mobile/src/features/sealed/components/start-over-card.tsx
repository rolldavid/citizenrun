import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { StandingCard } from '../view-models/sealed.types';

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
const END: ViewStyle = { height: space.x2 };

function wordsOf(
  kind: StandingCard['kind'],
  t: ReturnType<typeof useSealedT>['t'],
): { text: string; label: string } {
  switch (kind) {
    case 'replaced':
      return { text: t('sealed:card.replaced'), label: t('common:ui.retry') };
    case 'twoLists':
      return { text: t('sealed:card.twoLists'), label: t('sealed:card.account') };
    case 'wasReplaced':
      return { text: t('sealed:card.wasReplaced'), label: t('sealed:card.check') };
  }
}

/**
 * Something stands in the way of the chats that starting over ends. What may help without it comes first;
 * what gives the old ones up stands under it.
 */
export function StartOverCard({ card }: { card: StandingCard }): JSX.Element {
  const { t } = useSealedT();
  const theme = useTheme();
  const { text, label } = wordsOf(card.kind, t);
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID="sealed.card"
    >
      <View style={ROW}>
        <View style={LINE}>
          <Text role="label">{text}</Text>
        </View>
        <Button
          variant="secondary"
          size="sm"
          label={label}
          busy={card.isBusy}
          onPress={card.onGo}
          testID="sealed.card-go"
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
      {card.onStartOver === null ? (
        <View style={END} />
      ) : (
        <View style={LAST}>
          <StartOverPress isHeld={card.isBusy} onPress={card.onStartOver} />
        </View>
      )}
    </View>
  );
}
