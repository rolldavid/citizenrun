import { useState } from 'react';

import { navigateTo } from '@/lib/navigation';
import { storage } from '@/platform/storage';

import type { ReauthViewModel } from './reauth.types';
import { useReauth } from './use-reauth';
import type { WayInRequestedViewModel } from './way-in-requested.types';

/** Asks once on this device about the new way in that works from `startsAt`. */
export function useWayInRequested(startsAt: string): {
  vm: WayInRequestedViewModel;
  reauth: ReauthViewModel;
} {
  const reauth = useReauth();
  const [open, setOpen] = useState(() => storage.get('wayIn.told') !== startsAt);
  const onClose = (): void => {
    storage.set('wayIn.told', startsAt);
    setOpen(false);
  };
  const onSignIn = (): void => {
    onClose();
    reauth.openFor(() => {
      navigateTo('/settings/account');
    });
  };
  return { vm: { open, onClose, onSignIn }, reauth: reauth.vm };
}
