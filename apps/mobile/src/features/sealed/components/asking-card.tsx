import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { AskingBrowser } from '../view-models/places.types';

import { asksText, signedInText } from './present-places';
import { useSealedCtx } from './use-sealed-ctx';

// The ground and the edges of the other cards that stand over the chats.
const CARD: ViewStyle = {
  borderRadius: radius.row,
  paddingHorizontal: space.rowPadding,
  paddingVertical: space.x3,
  gap: space.x3,
};
const LINES: ViewStyle = { gap: space.x1 };
const ANSWERS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };

/** A browser of the person asks for the chats that are closed in it. Nothing opens without the yes. */
export function AskingCard({ card }: { card: AskingBrowser }): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID="sealed.card"
    >
      <View style={LINES} role="status" aria-live="polite">
        <Text role="label">{asksText(card.place, t)}</Text>
        <Text role="caption" tone="secondary">
          {signedInText(card.signedInAt, ctx)}
        </Text>
      </View>
      {card.asksToo ? (
        <Notice kind="warning" text={t('places:asksToo')} testID="sealed.card-asks-too" />
      ) : null}
      {card.isFailed ? (
        <Notice kind="error" text={t('errors:generic')} testID="sealed.card-failed" />
      ) : null}
      <View style={ANSWERS}>
        <Button
          variant="secondary"
          size="sm"
          label={t('places:yes')}
          busy={card.isBusy}
          onPress={card.onGo}
          testID="sealed.card-yes"
        />
        <Button
          variant="secondary"
          size="sm"
          label={t('places:no')}
          disabled={card.isBusy}
          onPress={card.onClose}
          testID="sealed.card-no"
        />
      </View>
    </View>
  );
}
