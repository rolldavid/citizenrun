import type { JSX } from 'react';

import { StudioFailed, StudioWaiting } from '@/features/post/components/studio-arrival';
import type { ArrivalModel } from '@/features/post/components/studio-arrival';
import { usePostT } from '@/features/post/components/use-post-t';
import { onDemand } from '@/lib/on-demand';
import { OnDemandDialog } from '@/ui/on-demand-dialog';

// SCR-create's dialog loads on demand, so what makes a post stays off every route's first load (D-164).
const dialogCode = onDemand(() => import('./create-dialog'));

/**
 * SCR-create over the app, for as long as it is open. Its frame stands at the press, with Create's
 * own loading blocks until the code arrives, or with another try where it does not.
 */
export function CreateDialogHost({ onClose }: { onClose: () => void }): JSX.Element {
  const { t } = usePostT();
  const load = dialogCode.useParts();
  const arrival: ArrivalModel = {
    presentation: 'dialog',
    studio: { stage: 'start' },
    onBack: onClose,
  };
  return (
    <OnDemandDialog
      load={load}
      frame={{
        size: 'media',
        title: t('post:create.title'),
        onClose,
        testID: 'post.create-dialog',
      }}
      waiting={<StudioWaiting vm={arrival} />}
      failed={(retry) => <StudioFailed vm={arrival} onRetry={retry} />}
    >
      {(parts, takesOver) => <parts.CreateDialog onClose={onClose} takesOver={takesOver} />}
    </OnDemandDialog>
  );
}
