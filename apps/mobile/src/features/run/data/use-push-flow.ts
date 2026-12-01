import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { registerThisDevice } from '@/lib/push-registration';
import { links } from '@/platform/links';
import { push } from '@/platform/push';
import type { PermissionState } from '@/platform/shared';

import type { RunPlanPush } from './run-flows.types';

/**
 * The run plan's alerts (PM-push). Nothing is asked at mount: the permission is read, and asked only
 * when the runner presses "Turn on notifications". Until the first read answers it counts as granted,
 * so the offer never flashes.
 */
export function usePushFlow(): RunPlanPush {
  const supported = push.supported;
  const [permission, setPermission] = useState<PermissionState>(
    supported ? 'granted' : 'unsupported',
  );

  useEffect(() => {
    if (!supported) {
      return undefined;
    }
    let live = true;
    const read = (): void => {
      void push.getPermission().then((state) => {
        if (live) setPermission(state);
      });
    };
    read();
    // The person may have changed it in the system settings.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') read();
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [supported]);

  const onEnable = useCallback(() => {
    void push.requestPermission().then((state) => {
      setPermission(state);
      if (state === 'granted' || state === 'limited') {
        void registerThisDevice();
      }
    });
  }, []);

  const onOpenSettings = useCallback(() => {
    void links.openAppSettings();
  }, []);

  return useMemo(
    () => ({ supported, permission, onEnable, onOpenSettings }),
    [supported, permission, onEnable, onOpenSettings],
  );
}
