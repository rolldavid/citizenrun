import type { ErrorCode, Me } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import { useMe, writeMeToCache } from '@/features/system';
import { restartFeed } from '@/lib/optimistic-feed';
import { failureCode, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';

import {
  updateAcceptsHelp,
  updateDmPolicy,
  updatePersonalize,
  updateTagPolicy,
} from '../data/profile-requests';
import { useOwnUserProfile } from '../data/use-own-user-profile';

import { showAcceptsHelpFor } from './settings-privacy.build';

import type { SettingsPrivacyViewModel } from './settings-privacy.types';

type PrivacyData = Extract<SettingsPrivacyViewModel, { status: 'ready' }>['data'];

/** SCR-settings-privacy: Me's choices; each control saves itself through E-ME-02 (not optimistic). */
export function useSettingsPrivacyViewModel(): SettingsPrivacyViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const [saving, setSaving] = useState<PrivacyData['saving']>(null);
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const busy = useRef(false);
  // The viewer's own public profile says whether the help switch is drawn; onboarding sets the
  // handle before settings are reachable.
  const ownProfile = useOwnUserProfile(me?.handle ?? null);
  const showAcceptsHelp = showAcceptsHelpFor(ownProfile.data ?? null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // One E-ME-02 at a time; Me changes only when the server answers (00 section 8.7)
  const save = (
    control: NonNullable<PrivacyData['saving']>,
    request: () => Promise<Outcome<Me>>,
  ): void => {
    busy.current = true;
    setSaving(control);
    setErrorCode(null);
    void request().then((outcome) => {
      busy.current = false;
      if (outcome.ok) {
        writeMeToCache(queryClient.get(), outcome.value);
        // The order on the screen was made with the old choice (INV-20).
        if (control === 'personalize') restartFeed(queryClient.get());
      }
      if (!mounted.current) return;
      setSaving(null);
      if (!outcome.ok) setErrorCode(failureCode(outcome.failure));
    });
  };

  const onSetTagPolicy = (p: Me['tagPolicy']): void => {
    // Offline is also the stale state: nothing is written
    if (!online || busy.current || me === null || p === me.tagPolicy) return;
    save('tagPolicy', () => updateTagPolicy(p));
  };

  const onSetPersonalize = (on: boolean): void => {
    if (!online || busy.current || me === null || on === me.personalize) return;
    save('personalize', () => updatePersonalize(on));
  };

  const onSetDmPolicy = (p: Me['dmPolicy']): void => {
    if (!online || busy.current || me === null || p === me.dmPolicy) return;
    save('dmPolicy', () => updateDmPolicy(p));
  };

  const onSetAcceptsHelp = (on: boolean): void => {
    if (!online || busy.current || me === null || on === me.acceptsHelp) return;
    save('acceptsHelp', () => updateAcceptsHelp(on));
  };

  const view = viewStateOf<PrivacyData | null>(
    [source],
    () =>
      me === null
        ? null
        : {
            me,
            saving,
            errorCode,
            onSetTagPolicy,
            onSetPersonalize,
            onSetDmPolicy,
            onSetAcceptsHelp,
            showAcceptsHelp,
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
