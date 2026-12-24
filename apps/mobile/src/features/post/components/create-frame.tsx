import type { JSX, ReactNode } from 'react';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { Dialog } from '@/ui/components/dialog';
import { Screen } from '@/ui/components/screen';
import { useAskFullScreen } from '@/ui/shells/full-screen';

import { useGuardedClose } from './use-guarded-close';
import { usePostT } from './use-post-t';

/**
 * What asking to close does in a dialog, one thing at a time: it ends typing, then clears the
 * selection, then goes back, which asks before work is lost.
 */
export function stepOut({ studio, onBack }: PostStudioViewModel): void {
  if (studio.typingBoxId !== null) studio.onEndTyping();
  else if (studio.boxId !== null) studio.onSelectBox(null);
  else onBack();
}

/**
 * SCR-create's frame, there at once while what it holds loads: the whole screen on a phone, and a
 * dialog over the app from the medium shell up. While the question about lost work stands over the
 * dialog, it stays. A phone's tab bar gives its room once something is being made.
 */
export function CreateFrame({
  vm,
  children,
}: {
  vm: PostStudioViewModel;
  children: ReactNode;
}): JSX.Element {
  const { t } = usePostT();
  const inDialog = vm.presentation === 'dialog';
  const onClose = useGuardedClose(vm.confirmDiscard, () => {
    stepOut(vm);
  });
  useAskFullScreen(!inDialog && vm.studio.stage !== 'start');
  return inDialog ? (
    <Dialog
      open={true}
      size="media"
      title={t('post:create.title')}
      onClose={onClose}
      testID="post.create-dialog"
    >
      {children}
    </Dialog>
  ) : (
    // On a phone the width of a feed is the window's own: the slide runs from edge to edge.
    <Screen appBar={null} scroll={false} width="feed" testID="post.create">
      {children}
    </Screen>
  );
}
