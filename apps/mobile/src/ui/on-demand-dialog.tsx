import { useState } from 'react';
import type { JSX, ReactNode } from 'react';

import type { PartsLoad } from '@/lib/on-demand';

import { Dialog } from './components/dialog';
import type { DialogProps } from './components/dialog';

export type OnDemandDialogProps<P> = {
  /** What the dialog's code has come to: `onDemand(…).useParts()`. */
  load: PartsLoad<P>;
  /** Another page is in front: the frame is not seen, and stands again on the way back. */
  behind?: boolean;
  /** The dialog's own frame, which stands until its code is here. */
  frame: Omit<DialogProps, 'open' | 'takesOver' | 'children'>;
  /** The loading blocks inside the frame. */
  waiting: ReactNode;
  /** What stands in them where the code did not come, with its way to try again. */
  failed: (retry: () => void) => ReactNode;
  /** The dialog itself. `takesOver` is what its C-Dialog takes: the frame stood in its place. */
  children: (parts: P, takesOver: boolean) => ReactNode;
};

/**
 * A dialog whose code loads on demand, for as long as it is open. Its frame stands at the press,
 * with loading blocks until the code arrives, or with another try where it does not. The dialog then
 * stands in the frame's place at once: it enters by itself only where nothing stood there.
 */
export function OnDemandDialog<P>({
  load,
  behind = false,
  frame,
  waiting,
  failed,
  children,
}: OnDemandDialogProps<P>): JSX.Element {
  const [waited] = useState(load.parts === null);
  if (load.parts !== null) {
    return <>{children(load.parts, waited)}</>;
  }
  return (
    <Dialog {...frame} open={!behind}>
      {load.failed ? failed(load.retry) : waiting}
    </Dialog>
  );
}
