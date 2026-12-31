import type { Me, SessionInfo } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';

import { useEmailCodeFlow, useLogoutEverywhere, useReauth, useWaysIn } from '@/features/auth';
import type { WaysIn } from '@/features/auth';
import { useMe, writeMeToCache } from '@/features/system';
import { passkeyOf, usePasskeyStanding } from '@/lib/chats-passkey';
import { usePrivateChats } from '@/lib/protected-chats';
import { useKeepFirst } from '@/lib/use-keep-first';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { useChatsElsewhere } from '../data/chats-elsewhere';
import type { SettingsAccountViewModel } from './settings-account.types';
import { removableWays } from './ways-in.build';

type AccountData = Extract<SettingsAccountViewModel, { status: 'ready' }>['data'];

function waysOf(me: Me, waysIn: WaysIn): AccountData['ways'] {
  const removable = removableWays(me);
  const { offered, change, errorCode, addPasskey, prepareTouch, removePasskey, removeMethod } =
    waysIn;
  return {
    passkeys: waysIn.passkeys.map(({ id, manager, createdAt }) => ({
      id,
      manager,
      createdAt,
      // It takes the touch of a passkey, which this browser may not have.
      onRemove:
        offered && removable.passkey
          ? () => {
              removePasskey(id);
            }
          : null,
    })),
    onAddPasskey: offered ? addPasskey : null,
    onAskRemovePasskey: prepareTouch,
    onRemoveEmail: removable.email
      ? () => {
          removeMethod('email');
        }
      : null,
    onRemoveGoogle: removable.google
      ? () => {
          removeMethod('google');
        }
      : null,
    change,
    errorCode,
  };
}

/** SCR-settings-account: E-ME-01; E-AUTH-01 and E-AUTH-02 with intent add_email (D-245); E-AUTH-10; the ways in (D-1231). */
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
  const waysIn = useWaysIn(me, reauth);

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
    waysIn.source === null ? [source] : [source, waysIn.source],
    () =>
      me === null
        ? null
        : {
            me,
            ways: waysOf(me, waysIn),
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
            // Signed in anew before the address is typed, as nobody should be sent a code for nothing.
            onOpenAddEmail: () => {
              reauth.run(me.session.sensitiveActionsUntil, flow.open);
            },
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
