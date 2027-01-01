import { useRef } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { keepTogether } from '@/ui/components/keep-together';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { useFocusOnMount } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { ScanViewModel } from '../view-models/places.types';

import { LockMark } from './lock-mark';
import { openText, openedText } from './present-places';
import { useFocusBack } from './use-focus-back';
import { useSealedT } from './use-sealed-t';

const SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const STEP: ViewStyle = { gap: space.x4, ...ROW_ROOM.content, paddingBottom: space.x2 };
const FRAME: ViewStyle = {
  alignSelf: 'center',
  width: size.qrCode,
  height: size.qrCode,
  borderRadius: radius.card,
  overflow: 'hidden',
  alignItems: 'center',
  justifyContent: 'center',
};
const WORDS: ViewStyle = { alignItems: 'center', ...ROW_ROOM.content, paddingTop: space.x4 };
const TITLE: ViewStyle = { marginTop: space.x4 };
const FOOT: ViewStyle = { gap: space.x2 };

type Camera = Extract<ScanViewModel['step'], { kind: 'camera' }>;

/** What the camera sees, with one line under it: where the code is, or what was wrong with the last. */
function CameraStep({ step, camera }: { step: Camera; camera: ReactElement | null }): JSX.Element {
  const { t } = useSealedT();
  const theme = useTheme();
  if (step.state === 'off' || step.state === 'blocked') {
    return (
      <Text role="body">
        {keepTogether(step.state === 'off' ? t('places:noCamera') : t('places:allowCamera'))}
      </Text>
    );
  }
  const line = (): string => {
    switch (step.problem) {
      case null:
        return t('places:scanWhere');
      case 'old':
        return t('places:scanOld');
      case 'other':
        return t('places:scanOther');
      case 'failed':
        return t('places:scanFailed');
    }
  };
  return (
    <>
      <View
        style={[FRAME, { backgroundColor: theme.color.well }]}
        role="img"
        aria-label={t('places:scan')}
        testID="sealed.camera"
      >
        {step.state === 'on' && camera !== null ? (
          camera
        ) : (
          <Icon name="qr" size="standard" tone="secondary" />
        )}
      </View>
      {/* The line is there from the start, so the camera keeps its place as it changes. */}
      <View role="status" aria-live="polite" testID="sealed.scan-line">
        <Text role="body" align="center" tone={step.problem === null ? 'secondary' : 'primary'}>
          {keepTogether(line())}
        </Text>
      </View>
    </>
  );
}

/** One sentence under the lock. It takes the focus as it comes, so it is said. */
function Sentence({ text }: { text: string }): JSX.Element {
  const ref = useRef<TextInstance>(null);
  useFocusOnMount(ref);
  return (
    <View style={WORDS}>
      <LockMark />
      <View style={TITLE}>
        <Text ref={ref} role="title" heading={2} align="center" focusTarget>
          {keepTogether(text)}
        </Text>
      </View>
    </View>
  );
}

/**
 * The sheet of a phone that has the chats: it reads the code another place shows, and asks once
 * before the chats open there.
 */
export function ScanSheet({
  vm,
  camera = null,
}: {
  vm: ScanViewModel;
  /** What the camera sees, drawn by whoever holds it; null draws the empty frame. */
  camera?: ReactElement | null;
}): JSX.Element {
  const { t } = useSealedT();
  const { step, onOpenSettings = null } = vm;
  const isBusy = step.kind === 'question' && step.isBusy;
  const connect = useFocusBack(isBusy);

  const foot = (): ReactNode => {
    switch (step.kind) {
      case 'camera':
        return step.state === 'blocked' && onOpenSettings !== null ? (
          <Button
            variant="primary"
            size="lg"
            fullWidth={true}
            label={t('common:device.openSettings')}
            onPress={onOpenSettings}
            testID="sealed.scan-settings"
          />
        ) : null;
      case 'question':
        return (
          <View style={FOOT}>
            <Button
              ref={connect}
              variant="primary"
              size="lg"
              fullWidth={true}
              label={t('places:connect')}
              busy={isBusy}
              onPress={vm.onConnect}
              testID="sealed.connect"
            />
            <Button
              variant="quiet"
              size="lg"
              fullWidth={true}
              label={t('common:cancel')}
              disabled={isBusy}
              onPress={vm.onClose}
              testID="sealed.connect-cancel"
            />
          </View>
        );
      case 'done':
        return (
          <Button
            variant="primary"
            size="lg"
            fullWidth={true}
            label={t('common:done')}
            onPress={vm.onClose}
            testID="sealed.scan-done"
          />
        );
    }
  };

  const title =
    step.kind === 'camera'
      ? t('places:scan')
      : step.kind === 'question'
        ? openText(step.place, t)
        : openedText(step.place, t);
  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={title}
      dismissible={!isBusy}
      footer={foot()}
      testID="sealed.scan-sheet"
    >
      {step.kind === 'camera' ? (
        <SheetHead
          title={title}
          takesFocus={false}
          onBack={null}
          onClose={vm.onClose}
          testID="sealed.scan-sheet"
        />
      ) : null}
      <ScrollView style={SCROLLS} showsVerticalScrollIndicator={false}>
        {step.kind === 'camera' ? (
          <View style={STEP}>
            <CameraStep step={step} camera={camera} />
          </View>
        ) : (
          <Sentence key={step.kind} text={title} />
        )}
      </ScrollView>
    </Sheet>
  );
}
