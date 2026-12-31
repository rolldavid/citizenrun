import type { SessionInfo } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';

import { useEmailCodeFlow, useLogoutEverywhere, useReauth } from '@/features/auth';
import { useMe, writeMeToCache } from '@/features/system';
import { passkeyOf, usePasskeyStanding } from '@/lib/chats-passkey';
import { usePrivateChats } from '@/lib/protected-chats';
import { useKeepFirst } from '@/lib/use-keep-first';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { useChatsElsewhere } from '../data/chats-elsewhere';
import type { SettingsAccountViewModel } from './settings-account.types';

type AccountData = Extract<SettingsAccountViewModel, { status: 'ready' }>['data'];

/** SCR-settings-account: E-ME-01; E-AUTH-01 and E-AUTH-02 with intent add_email (D-245); E-AUTH-10. */
export function useSettingsAccountViewModel(): SettingsAccountViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const closeFlow = useRef<(() => void) | null>(null);

  // The session is unchanged: info.token is null
  const onVerified = (info: SessionInfo): void => {
    writeMeToCache(queryClient.get(), info.me);
    closeFlow.current?.();
  };

  const reauth = useReauth();
  const flow = useEmailCodeFlow({
    intent: 'add_email',
    onVerified,
    onRecentSignInRequired: reauth.openFor,
  });
  const logoutAll = useLogoutEverywhere();
  // With a passkey the other devices open their private chats again; without one they lose them.
  const isElsewhere = useChatsElsewhere(me);
  const chats = usePrivateChats();
  const way = chats.status === 'open' ? passkeyOf(chats.open) : null;
  const { hasPasskey } = usePasskeyStanding(way);
  const leaving = hasPasskey === true ? 'needPasskey' : 'removed';
  const { vm: keeping, onAsk } = useKeepFirst(way, logoutAll.run);

  useEffect(() => {
    closeFlow.current = flow.close;
  });

  // Another device added an email meanwhile
  const { refusal, close } = flow;
  const refetchMe = source.refetch;
  useEffect(() => {
    if (refusal !== 'email_already_set') return;
    close();
    void refetchMe();
  }, [refusal, close, refetchMe]);

  const view = viewStateOf<AccountData | null>(
    [source],
    () =>
      me === null
        ? null
        : {
            me,
            addEmail: {
              // One sheet at a time: this one comes back, with its code, once the other closes.
              stage: reauth.vm.open ? 'closed' : flow.stage,
              email: flow.email,
              code: flow.code,
            },
            reauth: reauth.vm,
            logoutAll: { status: logoutAll.status, errorCode: logoutAll.errorCode },
            chatsElsewhere: isElsewhere ? leaving : null,
            keepFirst: isElsewhere ? { vm: keeping, onAsk } : null,
            onOpenAddEmail: flow.open,
            onCloseAddEmail: flow.close,
            onLogoutAll: logoutAll.run,
          },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
