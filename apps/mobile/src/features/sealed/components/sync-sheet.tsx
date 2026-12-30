import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { QrCode } from '@/ui/components/qr-code';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { SyncViewModel } from '../view-models/sealed.types';

import { KeepChoice } from './keep-choice';
import { problemText } from './present-sealed';
import { useSealedT } from './use-sealed-t';

export const LINK_SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
export const LINK_STEP: ViewStyle = {
  gap: space.x4,
  ...ROW_ROOM.content,
  paddingBottom: space.x2,
};
const CODE: ViewStyle = { alignItems: 'center' };
const FOOT: ViewStyle = { gap: space.x2 };

function titleOf(vm: SyncViewModel, t: ReturnType<typeof useSealedT>['t']): string {
  switch (vm.step.kind) {
    case 'code':
      return t('sealed:link.sync');
    case 'connected':
      return t('sealed:link.connected');
    case 'fresh':
      return t('sealed:link.fresh');
  }
}

/**
 * The sheet of a new device: it shows a code, the device in use scans it, and then it is connected.
 * Who has no other device can start fresh from here, and reads what that costs.
 */
export function SyncSheet({ vm }: { vm: SyncViewModel }): JSX.Element {
  const { t } = useSealedT();
  const { step, problem } = vm;

  const body = (): ReactNode => {
    switch (step.kind) {
      case 'code':
        return (
          <>
            <View style={CODE}>
              {step.code === null ? (
                <Skeleton shape="block" width={size.qrCode} height={size.qrCode} />
              ) : (
                <QrCode matrix={step.code} label={t('sealed:link.code')} />
              )}
            </View>
            <Text role="body">{t('sealed:link.codeHow')}</Text>
            {vm.onPasskey === null ? (
              <Text role="caption" tone="secondary" testID="sealed.elsewhere">
                {t('sealed:link.elsewhere')}
              </Text>
            ) : null}
          </>
        );
      case 'connected':
        return (
          <>
            <Text role="body">{t('sealed:link.connectedHere')}</Text>
            {step.keep === null ? null : <KeepChoice keep={step.keep} onKeep={vm.onKeep} />}
          </>
        );
      case 'fresh':
        return <Text role="body">{t('sealed:link.freshBody')}</Text>;
    }
  };

  const foot = (): ReactNode => {
    switch (step.kind) {
      case 'code':
        return (
          <View style={FOOT}>
            {vm.onPasskey === null ? null : (
              <Button
                variant="secondary"
                size="lg"
                fullWidth={true}
                label={t('sealed:link.usePasskey')}
                onPress={vm.onPasskey}
                testID="sealed.passkey"
              />
            )}
            <Button
              variant="quiet"
              size="lg"
              fullWidth={true}
              label={t('sealed:link.noOther')}
              onPress={vm.onNoOther}
              testID="sealed.no-other"
            />
          </View>
        );
      case 'connected':
        return (
          <Button
            variant="primary"
            size="lg"
            fullWidth={true}
            label={t('common:done')}
            onPress={vm.onClose}
            testID="sealed.sync-done"
          />
        );
      case 'fresh':
        return (
          <View style={FOOT}>
            <Button
              variant="secondary"
              size="lg"
              fullWidth={true}
              label={t('sealed:link.freshBack')}
              disabled={step.busy}
              onPress={vm.onBack}
              testID="sealed.fresh-back"
            />
            <Button
              variant="destructive"
              size="lg"
              fullWidth={true}
              label={t('sealed:link.freshConfirm')}
              busy={step.busy}
              onPress={vm.onFresh}
              testID="sealed.fresh"
            />
          </View>
        );
    }
  };

  const title = titleOf(vm, t);
  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={title}
      dismissible={step.kind !== 'fresh' || !step.busy}
      footer={foot()}
      testID="sealed.sync-sheet"
    >
      <SheetHead
        title={title}
        takesFocus={step.kind !== 'code'}
        onBack={null}
        // The last step and a question have their own ways out.
        onClose={step.kind === 'code' ? vm.onClose : null}
        testID="sealed.sync-sheet"
      />
      <ScrollView style={LINK_SCROLLS} showsVerticalScrollIndicator={false}>
        <View style={LINK_STEP}>
          {problem === null ? null : (
            <Notice kind="warning" text={problemText(problem, t)} testID="sealed.problem" />
          )}
          {body()}
        </View>
      </ScrollView>
    </Sheet>
  );
}
