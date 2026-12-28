import { useEffect } from 'react';
import type { JSX, ReactNode } from 'react';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useScreenFocused } from '@/lib/navigation';
import { ToastOutlet } from '@/ui/components/toast';
import { Dialog } from '@/ui/components/dialog';
import { Screen } from '@/ui/components/screen';
import { useSettleValue } from '@/ui/motion';
import { useAskFullScreen } from '@/ui/shells/full-screen';
import { DarkScope } from '@/ui/theme';
import { space } from '@/ui/tokens';

import { useDrawn } from './studio/use-drawn';
import { useGuardedClose } from './use-guarded-close';
import { usePostT } from './use-post-t';

/**
 * What Escape and the system's Back do, one thing at a time: end typing, then close Position, then
 * clear the selection, then go back, which asks before work is lost. Where there is none, they leave.
 */
export function stepOut({ studio, losesNothing, onBack, onLeave }: PostStudioViewModel): void {
  if (losesNothing) onLeave();
  else if (studio.typingBoxId !== null) studio.onEndTyping();
  else if (studio.positionOpen) studio.onTogglePosition();
  else if (studio.boxId !== null) studio.onSelectBox(null);
  else onBack();
}

type FrameProps = {
  vm: PostStudioViewModel;
  /** The dialog waits behind another page (CreateDialogHost). */
  behind?: boolean;
  /** The dialog that stood while the code loaded gives its place to this one. */
  takesOver?: boolean;
  /** The post was sent: the dialog leaves upward, into the feed it is now in. */
  sent?: boolean;
  children: ReactNode;
};

const FILL: ViewStyle = { flexGrow: 1, flexShrink: 1, minHeight: 0 };
/** How far the content of the dialog rises as it goes. */
const LEAVES_BY = space.x12;

/** What the dialog holds goes up while the dialog fades. */
function Leaves({ sent, children }: { sent: boolean; children: ReactNode }): JSX.Element {
  const { value, settle } = useSettleValue(0);
  useEffect(() => {
    if (sent) settle(1, 'snap');
  }, [sent, settle]);
  const up = useDrawn(() => {
    'worklet';
    return { transform: [{ translateY: -LEAVES_BY * value.get() }] };
  }, [value]);
  return <Animated.View style={[FILL, up]}>{children}</Animated.View>;
}

function DialogFrame({
  vm,
  behind = false,
  takesOver = false,
  sent = false,
  children,
}: FrameProps): JSX.Element {
  const { t } = usePostT();
  const onClose = useGuardedClose(vm.confirmDiscard, () => {
    stepOut(vm);
  });
  const onPressOutside = useGuardedClose(vm.confirmDiscard, vm.onLeave);
  return (
    <Dialog
      open={!behind && !sent}
      takesOver={takesOver}
      size="media"
      title={t('post:create.title')}
      onClose={onClose}
      onPressOutside={onPressOutside}
      testID="post.create-dialog"
    >
      <Leaves sent={sent}>{children}</Leaves>
    </Dialog>
  );
}

function ScreenFrame({ vm, children }: FrameProps): JSX.Element {
  // The screen stays mounted behind the other tabs, where it asks for nothing.
  const focused = useScreenFocused();
  useAskFullScreen(focused);
  return (
    // On a phone the width of a feed is the window's own: the slide runs from edge to edge.
    <Screen appBar={null} scroll={false} width="feed" testID="post.create">
      {children}
      {/* In here, so that what is said over the stage is as dark as the stage. */}
      <ToastOutlet place="window" active={focused} />
    </Screen>
  );
}

/**
 * SCR-create's frame, there at once while what it holds loads: the whole screen on a phone, and a
 * dialog over the app from the medium shell up. While the question about lost work stands over the
 * dialog, it stays. It is a stage: dark in both themes, and a phone's tab bar gives it its room.
 */
export function CreateFrame(props: FrameProps): JSX.Element {
  return (
    <DarkScope>
      {props.vm.presentation === 'dialog' ? <DialogFrame {...props} /> : <ScreenFrame {...props} />}
    </DarkScope>
  );
}
