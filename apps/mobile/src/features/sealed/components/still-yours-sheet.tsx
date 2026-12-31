import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { keepTogether } from '@/ui/components/keep-together';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { StillYours } from '../view-models/places.types';

import { PasskeyRow, PlaceRow } from './place-rows';
import { RemoveDialog } from './remove-dialog';
import { useSealedT } from './use-sealed-t';

const SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const ROWS: ViewStyle = { ...ROW_ROOM.content };
const FOOT: ViewStyle = { gap: space.x3 };
const OVER: ViewStyle = { opacity: 0 };

/**
 * Asked once over the chats that a passkey has just opened here: which of the others are still this
 * person's. Nothing goes by itself, and every way out is "Done".
 */
export function StillYoursSheet({ vm }: { vm: StillYours }): JSX.Element {
  const { t } = useSealedT();
  const { places, passkeys, onAskRemove, isOffline } = vm;
  const title = t('places:still', { count: places.length + passkeys.length });
  const row = { canRemove: !isOffline, onAskRemove };
  // The line of an hour that is over keeps its room: no row moves away under a finger.
  const isOver = !isOffline && !vm.isOnlyHere;
  return (
    <>
      <Sheet
        open={vm.open}
        onClose={vm.onClose}
        label={title}
        footer={
          <View style={FOOT}>
            <View role="status" aria-live="polite">
              <View style={isOver ? OVER : null} aria-hidden={isOver} testID="sealed.still-line">
                <Text role="caption" tone="secondary">
                  {isOffline ? t('common:ui.offline') : keepTogether(t('places:hour'))}
                </Text>
              </View>
            </View>
            <Button
              variant="primary"
              size="lg"
              fullWidth={true}
              label={t('common:done')}
              onPress={vm.onClose}
              testID="sealed.still-done"
            />
          </View>
        }
        testID="sealed.still-sheet"
      >
        <SheetHead
          title={title}
          takesFocus={true}
          onBack={null}
          // "Done" is the way out.
          onClose={null}
          testID="sealed.still-sheet"
        />
        <ScrollView style={SCROLLS} showsVerticalScrollIndicator={false}>
          <View style={ROWS}>
            {places.map((place) => (
              <PlaceRow key={place.id} place={place} {...row} />
            ))}
            {passkeys.map((passkey) => (
              <PasskeyRow key={passkey.id} passkey={passkey} {...row} />
            ))}
          </View>
        </ScrollView>
      </Sheet>
      <RemoveDialog removing={vm.removing} />
    </>
  );
}
