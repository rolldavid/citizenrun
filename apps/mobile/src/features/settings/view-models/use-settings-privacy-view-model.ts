import type { ErrorCode, Me } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import { useMe, writeMeToCache } from '@/features/system';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import { updateTagPolicy } from '../data/profile-requests';

import type { SettingsPrivacyViewModel } from './settings-privacy.types';

type PrivacyData = Extract<SettingsPrivacyViewModel, { status: 'ready' }>['data'];

/** SCR-settings-privacy: Me's choices; each control saves itself through E-ME-02 (not optimistic). */
export function useSettingsPrivacyViewModel(): SettingsPrivacyViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const [saving, setSaving] = useState<PrivacyData['saving']>(null);
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onSetTagPolicy = (p: Me['tagPolicy']): void => {
    // Offline is also the stale state: nothing is written
    if (!online || busy.current || me === null || p === me.tagPolicy) return;
    busy.current = true;
    setSaving('tagPolicy');
    setErrorCode(null);
    void updateTagPolicy(p).then((outcome) => {
      busy.current = false;
      if (outcome.ok) writeMeToCache(queryClient.get(), outcome.value);
      if (!mounted.current) return;
      setSaving(null);
      if (!outcome.ok) setErrorCode(failureCode(outcome.failure));
    });
  };

  const view = viewStateOf<PrivacyData | null>(
    [source],
    () => (me === null ? null : { me, saving, errorCode, onSetTagPolicy }),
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
