import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';
import { motion } from '@/ui/motion';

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
  // What stood on the stage as the post was sent: it is what leaves with the dialog.
  const [sent, setSent] = useState<PostStudioViewModel | null>(null);
  /** While the post is handed over: whether the view-model has closed it. */
  const handing = useRef<{ closed: boolean } | null>(null);
  const latest = useRef({ onClose, onEnded });
  useEffect(() => {
    latest.current = { onClose, onEnded };
  });
  const vm = useCreateViewModel({
    presentation: 'dialog',
    onClose: () => {
      if (handing.current === null) onClose();
      else handing.current.closed = true;
    },
    onEnded: () => {
      if (handing.current === null) onEnded();
    },
    inFront: !behind,
  });
  useEffect(() => {
    if (sent === null) return undefined;
    const timer = setTimeout(() => {
      latest.current.onClose();
      latest.current.onEnded();
    }, motion.duration.fade);
    return () => {
      clearTimeout(timer);
    };
  }, [sent]);
  const view: PostStudioViewModel = {
    ...vm,
    onPost: (caption) => {
      const hand = { closed: false };
      handing.current = hand;
      vm.onPost(caption);
      handing.current = null;
      if (hand.closed) setSent(vm);
    },
  };
  return (
    <CreateScreenView
      vm={sent ?? view}
      behind={behind}
      takesOver={takesOver}
      sent={sent !== null}
    />
  );
}

/**
 * SCR-create over the app, from the medium shell up: the dialog form, closed by its owner. A post
 * that ends closes it, and its owner takes it away in the same step; one that was sent leaves upward
 * first. Only where a refused post waits for the place of the one that ended does the dialog stay:
 * the next run stands there at once.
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
