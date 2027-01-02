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

import { asksText, placeText, signedInText } from './present-places';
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

/**
 * A browser of the person asks for the chats that are closed in it. Nothing opens without the yes, and after
 * the no that login can be logged out: whoever says no often does not know it (D-1274).
 */
export function AskingCard({ card }: { card: AskingBrowser }): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  const theme = useTheme();
  const { isRefused, isBusy } = card;
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'raised'), { backgroundColor: theme.color.surface }]}
      testID="sealed.card"
    >
      <View style={LINES} role="status" aria-live="polite">
        <Text role="label">{isRefused ? placeText(card.place, t) : asksText(card.place, t)}</Text>
        <Text role="caption" tone="secondary">
          {signedInText(card.signedInAt, ctx)}
        </Text>
      </View>
      {card.asksToo && !isRefused ? (
        <Notice kind="warning" text={t('places:asksToo')} testID="sealed.card-asks-too" />
      ) : null}
      {card.isFailed ? (
        <Notice kind="error" text={t('errors:generic')} testID="sealed.card-failed" />
      ) : null}
      <View style={ANSWERS}>
        <Button
          variant="secondary"
          size="sm"
          label={isRefused ? t('common:logOut') : t('places:yes')}
          busy={isBusy}
          onPress={isRefused ? card.onLogOut : card.onGo}
          testID={isRefused ? 'sealed.card-log-out' : 'sealed.card-yes'}
        />
        <Button
          variant="secondary"
          size="sm"
          label={isRefused ? t('unlock:notNow') : t('places:no')}
          disabled={isBusy}
          onPress={isRefused ? card.onClose : card.onNo}
          testID={isRefused ? 'sealed.card-not-now' : 'sealed.card-no'}
        />
      </View>
    </View>
  );
}
