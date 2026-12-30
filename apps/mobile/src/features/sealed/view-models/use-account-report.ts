import { newId } from '@citizenrun/shared';
import { useCallback, useMemo, useRef, useState } from 'react';

import type { AccountReport } from './sealed.types';

type State = Pick<AccountReport, 'target' | 'status'>;
const CLOSED: State = { target: null, status: 'idle' };

/**
 * The question before somebody is reported. The id is made as it opens, so that a second press on
 * the same question is the same report.
 */
export function useAccountReport(
  send: (id: string) => Promise<unknown>,
): AccountReport & { onOpen: (target: NonNullable<AccountReport['target']>) => void } {
  const [state, setState] = useState<State>(CLOSED);
  const asked = useRef<{ id: string; isBusy: boolean } | null>(null);
  const onOpen = useCallback((target: NonNullable<AccountReport['target']>) => {
    asked.current = { id: newId(), isBusy: false };
    setState({ target, status: 'idle' });
  }, []);
  const onClose = useCallback(() => {
    asked.current = null;
    setState(CLOSED);
  }, []);
  const onConfirm = useCallback(() => {
    const own = asked.current;
    if (own === null || own.isBusy) return;
    own.isBusy = true;
    setState(({ target }) => ({ target, status: 'sending' }));
    send(own.id).then(
      () => {
        if (asked.current === own) setState({ target: null, status: 'done' });
      },
      () => {
        own.isBusy = false;
        if (asked.current === own) setState(({ target }) => ({ target, status: 'error' }));
      },
    );
  }, [send]);
  return useMemo(
    () => ({ ...state, onOpen, onClose, onConfirm }),
    [state, onOpen, onClose, onConfirm],
  );
}
