import type { Me } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import { useReauth } from '@/features/auth';
import { readMeFromCache, useMe } from '@/features/system';
import { takeConfirmed } from '@/lib/google-answer';
import { clearRememberedNext, leaveForStart } from '@/lib/navigation';
import { setSessionEnding, setSessionPresence } from '@/lib/session-state';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { ViewState } from '@/lib/view-state';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';

import { deleteAccount } from '../data/delete-requests';

import type { SettingsDeleteError, SettingsDeleteViewModel } from './settings-delete-account.types';

type Status = 'idle' | 'confirming' | 'deleting' | 'deleted';

const EXPORT_HREF = '/settings/export';
const DELETE_PATH = '/settings/delete-account';

/** SCR-settings-delete-account: E-ME-03 behind the re-authentication sheet (CTL-35; D-570). */
export function useSettingsDeleteAccountViewModel(): SettingsDeleteViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const reauth = useReauth();
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<SettingsDeleteError | null>(null);
  // The Me shown once deleted: ending the session empties the query cache
  const [keptMe, setKeptMe] = useState<Me | null>(null);
  const busy = useRef(false);
  const ended = useRef(false);
  const { openFor } = reauth;

  const doDelete = (): void => {
    if (busy.current) return;
    busy.current = true;
    setStatus('deleting');
    setError(null);
    // The server closes the live socket for this end (4401); this flow ends the session and leaves.
    setSessionEnding(true);
    void deleteAccount().then((outcome) => {
      if (outcome.ok) {
        setKeptMe(readMeFromCache(queryClient.get()));
        setStatus('deleted');
        return;
      }
      busy.current = false;
      setSessionEnding(false);
      const code = failureCode(outcome.failure);
      if (code === 'recent_sign_in_required') {
        setStatus('confirming');
        openFor(doDelete, { confirms: 'account' });
        return;
      }
      setStatus('idle');
      const { failure } = outcome;
      const seconds = failure.kind === 'api' ? failure.retryAfterSeconds : null;
      setError({ code, retryAfterSeconds: seconds });
    });
  };

  // D-570: the screen shows 'deleted' first, then the session ends, then the app leaves
  useEffect(() => {
    if (status !== 'deleted' || ended.current) return;
    ended.current = true;
    void (async () => {
      setSessionPresence('absent');
      clearRememberedNext();
      const cleared = session.endLocal('account_deleted');
      leaveForStart();
      await cleared;
      setSessionEnding(false);
    })();
  }, [status]);

  // The person said yes, then signed in on Google's own page: it is finished here.
  const isHere = me !== null;
  const latest = useRef(doDelete);
  useEffect(() => {
    latest.current = doDelete;
  });
  useEffect(() => {
    if (isHere && takeConfirmed(DELETE_PATH) === 'account') latest.current();
  }, [isHere]);

  const onAskDelete = (): void => {
    if (busy.current) return;
    setStatus('confirming');
    setError(null);
  };

  const onCancel = (): void => {
    if (busy.current) return;
    setStatus('idle');
  };

  const onConfirm = (): void => {
    if (!online || busy.current || me === null) return;
    openFor(doDelete, { confirms: 'account' });
  };

  const live = viewStateOf<Me | null>([source], () => me, online);
  const view: ViewState<Me | null> =
    status === 'deleted' && keptMe !== null
      ? { status: 'ready', data: keptMe, refreshing: false, stale: false }
      : live;
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return {
    ...view,
    data: {
      me: view.data,
      status,
      error,
      reauth: reauth.vm,
      exportHref: EXPORT_HREF,
      onAskDelete,
      onConfirm,
      onCancel,
    },
  };
}
