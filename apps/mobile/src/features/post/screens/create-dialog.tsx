import { useState } from 'react';
import type { JSX } from 'react';

import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';

import { CreateScreenView } from './create-screen';

type CreateDialogProps = {
  behind?: boolean;
  onClose: () => void;
  /** It follows the dialog that stood while its code loaded. */
  takesOver?: boolean;
};

/** One post from its start to its hand-over or its discard. */
function CreateRun({
  behind = false,
  onClose,
  takesOver = false,
  onEnded,
}: CreateDialogProps & { onEnded: () => void }): JSX.Element {
  const vm = useCreateViewModel({ presentation: 'dialog', onClose, onEnded, inFront: !behind });
  return <CreateScreenView vm={vm} behind={behind} takesOver={takesOver} />;
}

/**
 * SCR-create over the app, from the medium shell up: the dialog form, closed by its owner. A post
 * that ends closes it, and its owner takes it away in the same step. Only where a refused post waits
 * for the place of the one that ended does the dialog stay: the next run stands there at once.
 */
export function CreateDialog({ takesOver = false, ...props }: CreateDialogProps): JSX.Element {
  const [run, setRun] = useState(0);
  return (
    <CreateRun
      key={run}
      {...props}
      takesOver={takesOver || run > 0}
      onEnded={() => {
        setRun((last) => last + 1);
      }}
    />
  );
}
