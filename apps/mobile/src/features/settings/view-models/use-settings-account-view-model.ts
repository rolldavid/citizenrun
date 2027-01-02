import type { Me, SessionInfo } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import {
  createPasskeyTouch,
  removalOf,
  useEmailCodeFlow,
  useLogoutEverywhere,
  useReauth,
  useWaysIn,
} from '@/features/auth';
import type { WaysIn } from '@/features/auth';
import { useMe, writeMeToCache } from '@/features/system';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { useKeepFirst } from '@/lib/use-keep-first';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { useChatsElsewhere } from '../data/chats-elsewhere';
import { keepWithNewPasskey } from '../data/keep-new-passkey';
import type { SettingsAccountViewModel } from './settings-account.types';
import { useChatsHere } from './use-chats-here';
import { removableWays } from './ways-in.build';

/** What the sign-in before logging out of every device is made for (D-1251). */
const LOGOUT_ALL = 'sessions';

type AccountData = Extract<SettingsAccountViewModel, { status: 'ready' }>['data'];

function waysOf(me: Me, waysIn: WaysIn): AccountData['ways'] {
  const removable = removableWays(me);
  const { offered, change, error, removed, addPasskey, removePasskey, removeMethod } = waysIn;
  const waiting = me.waitingWayIn;
  return {
    passkeys: waysIn.passkeys.map(({ id, manager, createdAt }) => ({
      id,
      manager,
      createdAt,
      onRemove: removable.passkey
        ? () => {
            removePasskey(id);
          }
        : null,
    })),
    onAddPasskey: offered ? addPasskey : null,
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
    error,
    removed,
    notKept:
      waysIn.notKept === null
        ? null
        : { onAgain: waysIn.notKept === 'failed' ? waysIn.keepChats : null },
    waiting:
      waiting === null
        ? null
        : { kind: waiting.kind, startsAt: waiting.startsAt, onCancel: waysIn.cancelWaiting },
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
    onSignInFirst: (again, refusal) => {
      reauth.openFor(again, { refusal });
    },
  });
  const logoutAll = useLogoutEverywhere((again) => {
    reauth.openFor(again, { confirms: LOGOUT_ALL });
  });
  // With a passkey the other devices open their private chats again; without one they lose them.
  const isElsewhere = useChatsElsewhere(me);
  const { way, standing } = useChatsHere(me);
  const { hasPasskey } = standing;
  const leaving = hasPasskey === true ? 'needPasskey' : 'removed';
  const { vm: keeping, onAsk } = useKeepFirst(way, logoutAll.run);
  const waysIn = useWaysIn(me, reauth, CHATS_PASSKEY_OPEN ? keepWithNewPasskey : null);
  const [passkeyTouch] = useState(createPasskeyTouch);
  const { keptUntil } = logoutAll;
  const canTouch = waysIn.offered && waysIn.passkeys.length > 0;
  const isLogoutAll = reauth.vm.confirms === LOGOUT_ALL;
  // A passkey is often taken off because the device it was made on is gone (D-1265).
  const isPasskeyOff = removalOf(reauth.vm.confirms)?.kind === 'passkey';

  useEffect(() => {
    closeFlow.current = flow.close;
  });

  const mayTouch = keptUntil !== null && canTouch;
  useEffect(() => {
    if (mayTouch) passkeyTouch.prepare();
  }, [mayTouch, passkeyTouch]);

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
            reauth: {
              ...reauth.vm,
              lostDevice: isPasskeyOff ? (isElsewhere ? leaving : 'plain') : null,
              onLogoutOthers:
                isLogoutAll || isPasskeyOff
                  ? () => {
                      reauth.vm.onClose();
                      logoutAll.runOthers();
                    }
                  : null,
            },
            logoutAll: {
              status: logoutAll.status,
              errorCode: logoutAll.errorCode,
              othersOut: logoutAll.othersOut,
              stays:
                keptUntil === null
                  ? null
                  : {
                      until: keptUntil,
                      onTouch: canTouch
                        ? () => {
                            logoutAll.runOthers(() =>
                              passkeyTouch.touch(waysIn.passkeys.map(({ id }) => id)),
                            );
                          }
                        : null,
                    },
            },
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
