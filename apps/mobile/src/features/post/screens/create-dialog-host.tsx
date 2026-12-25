import { useState } from 'react';
import type { JSX } from 'react';

import { StudioFailed, StudioWaiting } from '@/features/post/components/studio-arrival';
import type { ArrivalModel } from '@/features/post/components/studio-arrival';
import { usePostT } from '@/features/post/components/use-post-t';
import { onDemand } from '@/lib/on-demand';
import { Dialog } from '@/ui/components/dialog';

// SCR-create's dialog loads on demand, so what makes a post stays off every route's first load (D-164).
const dialogCode = onDemand(() => import('./create-dialog'));

/**
 * SCR-create over the app, for as long as it is open. Its frame stands at the press, with Create's
 * own loading blocks until the code arrives, or with another try where it does not.
 */
export function CreateDialogHost({
  behind = false,
  onClose,
}: {
  /** Another page is in front: the dialog is not seen and keeps what is being made. */
  behind?: boolean;
  onClose: () => void;
}): JSX.Element {
  const { t } = usePostT();
  const { parts, failed, retry } = dialogCode.useParts();
  // Create fades in by itself only where nothing stood in its place.
  const [waited] = useState(parts === null);
  if (parts !== null) {
    return <parts.CreateDialog behind={behind} onClose={onClose} takesOver={waited} />;
  }
  const arrival: ArrivalModel = {
    presentation: 'dialog',
    studio: { stage: 'start' },
    onBack: onClose,
  };
  return (
    <Dialog
      open={!behind}
      size="media"
      title={t('post:create.title')}
      onClose={onClose}
      testID="post.create-dialog"
    >
      {failed ? <StudioFailed vm={arrival} onRetry={retry} /> : <StudioWaiting vm={arrival} />}
    </Dialog>
  );
}
