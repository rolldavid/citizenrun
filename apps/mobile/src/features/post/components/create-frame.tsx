import type { JSX, ReactNode } from 'react';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useScreenFocused } from '@/lib/navigation';
import { Dialog } from '@/ui/components/dialog';
import { Screen } from '@/ui/components/screen';
import { useAskFullScreen } from '@/ui/shells/full-screen';

import { useGuardedClose } from './use-guarded-close';
import { usePostT } from './use-post-t';

/**
 * What Escape and the system's Back do, one thing at a time: end typing, then clear the selection,
 * then go back, which asks before work is lost. Where there is none, they leave.
 */
export function stepOut({ studio, losesNothing, onBack, onLeave }: PostStudioViewModel): void {
  if (losesNothing) onLeave();
  else if (studio.typingBoxId !== null) studio.onEndTyping();
  else if (studio.boxId !== null) studio.onSelectBox(null);
  else onBack();
}

type FrameProps = {
  vm: PostStudioViewModel;
  /** The dialog waits behind another page (CreateDialogHost). */
  behind?: boolean;
  /** The dialog that stood while the code loaded gives its place to this one. */
  takesOver?: boolean;
  children: ReactNode;
};

function DialogFrame({ vm, behind = false, takesOver = false, children }: FrameProps): JSX.Element {
  const { t } = usePostT();
  const onClose = useGuardedClose(vm.confirmDiscard, () => {
    stepOut(vm);
  });
  const onPressOutside = useGuardedClose(vm.confirmDiscard, vm.onLeave);
  return (
    <Dialog
      open={!behind}
      takesOver={takesOver}
      size="media"
      title={t('post:create.title')}
      onClose={onClose}
      onPressOutside={onPressOutside}
      testID="post.create-dialog"
    >
      {children}
    </Dialog>
  );
}

function ScreenFrame({ vm, children }: FrameProps): JSX.Element {
  // The screen stays mounted behind the other tabs, where it asks for nothing.
  const focused = useScreenFocused();
  useAskFullScreen(focused && vm.studio.stage !== 'start');
  return (
    // On a phone the width of a feed is the window's own: the slide runs from edge to edge.
    <Screen appBar={null} scroll={false} width="feed" testID="post.create">
      {children}
    </Screen>
  );
}

/**
 * SCR-create's frame, there at once while what it holds loads: the whole screen on a phone, and a
 * dialog over the app from the medium shell up. While the question about lost work stands over the
 * dialog, it stays. A phone's tab bar gives its room once something is being made.
 */
export function CreateFrame(props: FrameProps): JSX.Element {
  return props.vm.presentation === 'dialog' ? (
    <DialogFrame {...props} />
  ) : (
    <ScreenFrame {...props} />
  );
}
