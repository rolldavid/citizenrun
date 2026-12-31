import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { ChatsCard } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

const CARD: ViewStyle = {
  gap: space.x3,
  borderRadius: radius.row,
  paddingVertical: space.x2,
  // The rows of the list stand right under it: their words share one edge.
  paddingHorizontal: space.rowPadding,
};
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start' };
const WORDS: ViewStyle = { flex: 1, gap: space.x1, marginRight: space.x3 };
const CHOICES: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  paddingBottom: space.x1,
};

/** Asks a browser, over its chats and in front of none, what it is to keep of private ones. */
export function KeepCard({ card }: { card: Extract<ChatsCard, { kind: 'keep' }> }): JSX.Element {
  const theme = useTheme();
  const { t } = useSealedT();
  return (
    <View
      testID="sealed.card"
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
    >
      <View style={HEAD}>
        <View style={WORDS}>
          <Text role="label">{t('sealed:keep.card')}</Text>
          <Text role="caption" tone="secondary">
            {t('sealed:keep.cardBody')}
          </Text>
        </View>
        <IconButton
          variant="plain"
          size="sm"
          icon="close"
          label={t('common:ui.close')}
          onPress={card.onClose}
          testID="sealed.card-close"
        />
      </View>
      <View style={CHOICES}>
        <Button
          variant="secondary"
          size="sm"
          label={t('sealed:keep.here')}
          onPress={() => {
            card.onKeep('trusted');
          }}
          testID="sealed.card-keep-trusted"
        />
        <Button
          variant="secondary"
          size="sm"
          label={t('sealed:keep.now')}
          onPress={() => {
            card.onKeep('session');
          }}
          testID="sealed.card-keep-session"
        />
      </View>
    </View>
  );
}
