import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { Button } from '@/ui/components/button';
import { DropZone } from '@/ui/components/drop-zone';
import { Menu } from '@/ui/components/menu';
import { Notice } from '@/ui/components/notice';
import type { NoticeProps } from '@/ui/components/notice';
import { space } from '@/ui/tokens';

import { isPaused, presentChoose, presentFailure } from './present-create';
import { usePostT } from './use-post-t';

/** What the camera is opened for. */
export type CaptureMode = 'photo' | 'video';

const BUTTONS: ViewStyle = { paddingTop: space.x6 };
const SECOND: ViewStyle = { marginTop: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x4 };
const ZONE: ViewStyle = { flex: 1 };

/** Nothing happens: what a paused control does when it is pressed. */
function nothing(): void {
  // Posting is paused.
}

/**
 * The failure of the screen as one notice: its sentence and, where the person can put it right,
 * the one way to do so. A blocked permission opens the app's settings; a camera that was not
 * allowed is asked for again, for what was being taken.
 */
export function CreateNotice({
  vm,
  mode,
}: {
  vm: CreateViewModel;
  mode: CaptureMode;
}): JSX.Element | null {
  const { t } = usePostT();
  const failure = presentFailure(vm, t);
  if (failure === null) {
    return null;
  }
  const action = ((): NoticeProps['action'] => {
    switch (failure.action) {
      case 'openSettings':
        return {
          label: t('common:device.openSettings'),
          onPress: vm.onOpenSettings,
          testID: 'post.failure-settings',
        };
      case 'allow':
        return {
          label: t('common:device.allow'),
          onPress: () => {
            vm.onCapture(mode);
          },
          testID: 'post.failure-allow',
        };
      case null:
        return undefined;
    }
  })();
  return (
    <Notice
      kind={failure.kind}
      text={failure.text}
      {...(action === undefined ? {} : { action })}
      testID="post.failure"
    />
  );
}

/**
 * The pick stage of a phone: one button that opens the photo library and, where the device has
 * a camera to offer, one that opens it for a photo or a video. While posting is paused the first
 * says so and the second is not offered.
 */
export function PickButtons({
  vm,
  mode,
  onMode,
}: {
  vm: CreateViewModel;
  mode: CaptureMode;
  onMode: (mode: CaptureMode) => void;
}): JSX.Element {
  const { t } = usePostT();
  const [menuOpen, setMenuOpen] = useState(false);
  const captureButton = useRef<HostInstance | null>(null);
  const choose = presentChoose(vm, t);
  const capture = vm.capabilities.capture && !isPaused(vm.flags);

  const take = (next: CaptureMode) => (): void => {
    onMode(next);
    vm.onCapture(next);
  };

  return (
    <View style={BUTTONS}>
      <Button
        variant="secondary"
        fullWidth={true}
        label={choose.label}
        disabled={choose.disabled}
        busy={choose.busy}
        // The press itself opens the chooser: a browser opens one for nothing later than that.
        onPress={vm.onChoose}
        testID="post.file-input"
      />
      {capture ? (
        <View ref={captureButton} collapsable={false} style={SECOND}>
          <Button
            variant="secondary"
            fullWidth={true}
            label={t('post:create.capture')}
            onPress={() => {
              setMenuOpen(true);
            }}
            testID="post.capture"
          />
        </View>
      ) : null}
      <Menu
        open={menuOpen}
        onClose={() => {
          setMenuOpen(false);
        }}
        anchor={captureButton}
        items={[
          { id: 'photo', label: t('post:create.capturePhoto'), onSelect: take('photo') },
          { id: 'video', label: t('post:create.captureVideo'), onSelect: take('video') },
        ]}
        label={t('post:create.capture')}
        testID="post.capture-menu"
      />
      {vm.failure === null ? null : (
        <View style={UNDER}>
          <CreateNotice vm={vm} mode={mode} />
        </View>
      )}
    </View>
  );
}

/**
 * The pick stage of the dialog: the drop zone, filling the media pane. While a file is held over
 * the page the zone is named by what dropping it does.
 */
export function PickDrop({ vm }: { vm: CreateViewModel }): JSX.Element {
  const { t } = usePostT();
  const choose = presentChoose(vm, t);
  return (
    <View
      style={ZONE}
      role="group"
      aria-label={vm.dragging ? t('common:device.upload.dropHere') : t('post:create.dropTitle')}
    >
      <DropZone
        title={t('post:create.dropTitle')}
        helper={t('post:create.dropHelper')}
        chooseLabel={choose.label}
        // The press itself opens the chooser.
        onChoose={choose.disabled ? nothing : vm.onChoose}
        active={vm.dragging}
        testID="post.drop-zone"
      />
    </View>
  );
}
