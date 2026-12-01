import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  lastPushRegistration,
  registerThisDevice,
  useLastPushRegistration,
} from '@/lib/push-registration';
import { links } from '@/platform/links';
import { push } from '@/platform/push';
import type { PermissionState } from '@/platform/shared';

export type PushDeviceState = {
  known: boolean; // false until the first getPermission answered (always true when unsupported)
  supported: boolean; // push.supported
  permission: PermissionState; // 'unsupported' when !supported
  registered: boolean; // lastPushRegistration()?.kind === 'sent'
  onEnable: () => void;
  onOpenSettings: () => void;
};

type PermissionRead = { known: boolean; permission: PermissionState };

function isGranted(permission: PermissionState): boolean {
  return permission === 'granted' || permission === 'limited';
}

/**
 * Whether this device can and does get pushes (PM-push). The permission is read at mount and on each
 * return to the app; it is asked for only through `onEnable`, and never once the system refuses to
 * prompt. Registration goes through registerThisDevice, which sends E-ME-15.
 */
export function usePushDeviceState(): PushDeviceState {
  const supported = push.supported;
  const [read, setRead] = useState<PermissionRead>(() =>
    supported
      ? { known: false, permission: 'undetermined' }
      : { known: true, permission: 'unsupported' },
  );
  const last = useLastPushRegistration();
  const registeredAfterRead = useRef(false);

  useEffect(() => {
    if (!supported) {
      return undefined;
    }
    let live = true;
    const readPermission = (): void => {
      push.getPermission().then(
        (permission) => {
          if (live) setRead({ known: true, permission });
        },
        () => {
          if (live) setRead((previous) => ({ ...previous, known: true }));
        },
      );
    };
    readPermission();
    // The person may have changed it in the system settings.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') readPermission();
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [supported]);

  // A permission granted before this screen: register once, unless a registration already settled.
  useEffect(() => {
    if (!supported || !read.known || registeredAfterRead.current) return;
    registeredAfterRead.current = true;
    if (isGranted(read.permission) && lastPushRegistration() === null) {
      void registerThisDevice();
    }
  }, [supported, read.known, read.permission]);

  const permission = supported ? read.permission : 'unsupported';

  const onEnable = useCallback(() => {
    if (!supported || permission === 'blocked' || permission === 'unsupported') return;
    void push.requestPermission().then((answer) => {
      setRead({ known: true, permission: answer });
      if (isGranted(answer)) {
        void registerThisDevice();
      }
    });
  }, [supported, permission]);

  const onOpenSettings = useCallback(() => {
    void links.openAppSettings();
  }, []);

  return useMemo(
    () => ({
      known: supported ? read.known : true,
      supported,
      permission,
      registered: last?.kind === 'sent',
      onEnable,
      onOpenSettings,
    }),
    [supported, read.known, permission, last, onEnable, onOpenSettings],
  );
}
