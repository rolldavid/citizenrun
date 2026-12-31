import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { keepTogether } from '@/ui/components/keep-together';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { NewPlace } from '../view-models/places.types';

import { keepName, newText, placeText } from './present-places';
import { RemoveDialog } from './remove-dialog';
import { useSealedT } from './use-sealed-t';

// The ground and the edges of the other card that stands over the chats.
const CARD: ViewStyle = { borderRadius: radius.row, paddingHorizontal: space.rowPadding };
const ASKS: ViewStyle = { ...CARD, paddingVertical: space.x3 };
const SAYS: ViewStyle = { ...CARD, paddingVertical: space.x2 };
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const LINE: ViewStyle = { flex: 1 };
const ANSWERS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginTop: space.x3,
};

/**
 * The chats were opened somewhere else, and this place tells of it. "Yes" is all there is to it;
 * "No" asks once before that place is taken off, and then the card says that it is done.
 */
export function NewPlaceCard({ card }: { card: NewPlace }): JSX.Element {
  const { t } = useSealedT();
  const theme = useTheme();
  const isNew = card.state === 'new';
  return (
    <>
      <View
        style={[
          isNew ? ASKS : SAYS,
          elevationStyle(theme.name, 'raised'),
          { backgroundColor: theme.color.surface },
        ]}
        testID="sealed.card"
      >
        <View style={ROW}>
          {/* One region for both sentences, so that the second is said as it comes. */}
          <View style={LINE} role="status" aria-live="polite">
            <Text role="label">
              {isNew
                ? newText(card.place, t)
                : keepTogether(t('places:removed', { name: keepName(placeText(card.place, t)) }))}
            </Text>
          </View>
          {isNew ? null : (
            <IconButton
              variant="plain"
              size="sm"
              icon="close"
              label={t('common:ui.close')}
              onPress={card.onClose}
              testID="sealed.card-close"
            />
          )}
        </View>
        {isNew ? (
          <View style={ANSWERS}>
            <Button
              variant="secondary"
              size="sm"
              label={t('places:yes')}
              onPress={card.onGo}
              testID="sealed.card-yes"
            />
            <Button
              variant="secondary"
              size="sm"
              label={t('places:no')}
              onPress={card.onNo}
              testID="sealed.card-no"
            />
          </View>
        ) : null}
      </View>
      <RemoveDialog removing={card.removing} />
    </>
  );
}
