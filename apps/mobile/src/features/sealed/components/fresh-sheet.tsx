import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { FreshStart } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

const SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const WORDS: ViewStyle = { gap: space.x4, ...ROW_ROOM.content, paddingBottom: space.x2 };
const FOOT: ViewStyle = { gap: space.x2 };

/** The question before somebody begins again without their earlier chats. Going back comes first. */
export function FreshSheet({ vm }: { vm: FreshStart }): JSX.Element {
  const { t } = useSealedT();
  const title = t('sealed:link.fresh');
  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={title}
      dismissible={!vm.isBusy}
      footer={
        <View style={FOOT}>
          <Button
            variant="secondary"
            size="lg"
            fullWidth={true}
            label={t('sealed:link.freshBack')}
            disabled={vm.isBusy}
            onPress={vm.onClose}
            testID="sealed.fresh-back"
          />
          <Button
            variant="destructive"
            size="lg"
            fullWidth={true}
            label={t('sealed:link.freshConfirm')}
            busy={vm.isBusy}
            onPress={vm.onFresh}
            testID="sealed.fresh"
          />
        </View>
      }
      testID="sealed.fresh-sheet"
    >
      <SheetHead
        title={title}
        takesFocus={true}
        onBack={null}
        // The question has its own ways out.
        onClose={null}
        testID="sealed.fresh-sheet"
      />
      <ScrollView style={SCROLLS} showsVerticalScrollIndicator={false}>
        <View style={WORDS}>
          {vm.isBroken ? (
            <Notice kind="warning" text={t('sealed:link.broken')} testID="sealed.problem" />
          ) : null}
          <Text role="body">
            {vm.isHere ? t('sealed:link.freshHere') : t('sealed:link.freshBody')}
          </Text>
        </View>
      </ScrollView>
    </Sheet>
  );
}
