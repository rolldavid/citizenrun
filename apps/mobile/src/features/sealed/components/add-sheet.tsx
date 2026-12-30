import type { JSX, ReactElement, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { Notice } from '@/ui/components/notice';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { AddViewModel } from '../view-models/sealed.types';

import { deviceText, problemText } from './present-sealed';
import { LINK_SCROLLS, LINK_STEP } from './sync-sheet';
import { useSealedT } from './use-sealed-t';

const FRAME: ViewStyle = {
  alignSelf: 'center',
  width: size.qrCode,
  height: size.qrCode,
  borderRadius: radius.card,
  overflow: 'hidden',
  alignItems: 'center',
  justifyContent: 'center',
};
const FOUND: ViewStyle = { gap: space.x2 };

/**
 * The sheet of a device in use: it reads the new device's code and asks once. The device's own unlock
 * follows, and then the new one is connected.
 */
export function AddSheet({
  vm,
  camera = null,
}: {
  vm: AddViewModel;
  /** What the camera sees, drawn by whoever holds it; null draws the empty frame. */
  camera?: ReactElement | null;
}): JSX.Element {
  const { t } = useSealedT();
  const theme = useTheme();
  const { step, problem } = vm;

  const body = (): ReactNode => {
    switch (step.kind) {
      case 'camera':
        return step.state === 'off' ? (
          <Text role="body">{t('sealed:link.noCamera')}</Text>
        ) : (
          <>
            <View
              style={[FRAME, { backgroundColor: theme.color.well }]}
              role="img"
              aria-label={t('sealed:link.camera')}
              testID="sealed.camera"
            >
              {step.state === 'on' && camera !== null ? (
                camera
              ) : (
                <Icon name="qr" size="standard" tone="secondary" />
              )}
            </View>
            <Text role="body">{t('sealed:link.cameraHow')}</Text>
          </>
        );
      case 'found':
        return (
          <View style={FOUND}>
            <Text role="bodyStrong" testID="sealed.asking">
              {t('sealed:link.asking', { device: deviceText(step.device, t) })}
            </Text>
            <Text role="body">{t('sealed:link.askingBody')}</Text>
          </View>
        );
      case 'connected':
        return <Text role="body">{t('sealed:link.connectedOther')}</Text>;
    }
  };

  const foot = (): ReactNode => {
    switch (step.kind) {
      case 'camera':
        return null;
      case 'found':
        return (
          <Button
            variant="primary"
            size="lg"
            fullWidth={true}
            label={t('sealed:link.connect')}
            busy={step.busy}
            onPress={vm.onConnect}
            testID="sealed.connect"
          />
        );
      case 'connected':
        return (
          <Button
            variant="primary"
            size="lg"
            fullWidth={true}
            label={t('common:done')}
            onPress={vm.onClose}
            testID="sealed.add-done"
          />
        );
    }
  };

  const title = step.kind === 'connected' ? t('sealed:link.connected') : t('sealed:link.add');
  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={title}
      dismissible={step.kind !== 'found' || !step.busy}
      footer={foot()}
      testID="sealed.add-sheet"
    >
      <SheetHead
        title={title}
        takesFocus={step.kind !== 'camera'}
        onBack={null}
        onClose={step.kind === 'connected' ? null : vm.onClose}
        testID="sealed.add-sheet"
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
