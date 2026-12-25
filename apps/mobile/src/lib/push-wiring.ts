import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { push } from '@/platform/push';
import type { PushData } from '@/platform/push';

import { getI18n } from './i18n';
import { closeRunPlanSheet } from './navigation';
import { pushChannelNames } from './push-channels';
import { markPushRead, pushTarget } from './push-open';
import { usePushRegistration } from './push-registration';
import { assertRouterPath } from './router-path';
import { getSessionPresence, useSessionPresence } from './session-state';

export type PushWiringInput = {
  boot: 'starting' | 'ready';
  navigatorReady: boolean;
  signedIn: boolean; // a session exists and Me is loaded
  onUnreadChanged: (unread: number) => void;
};

// Once per process: a remount of the root layout neither creates the channels again nor takes the
// launch tap twice.
let initStarted = false;
let initDone = false;
let launchHandled = false;

/** The root layout's push wiring (SCR-root-layout): channels, registration and taps. */
export function usePushWiring(input: PushWiringInput): void {
  const latest = useRef(input);
  // First of the hook's effects, so the others read this render's input.
  useEffect(() => {
    latest.current = input;
  });
  const [initialized, setInitialized] = useState(initDone);
  // A tapped notification's id kept while a session exists but Me is still loading (the cold-start
  // tap usually comes first); it is marked read once Me is loaded, and dropped when the session ends.
  const heldNid = useRef<string | null>(null);
  const presence = useSessionPresence();

  // Effects run after the first paint (D-195). Only the five channels every account has; none for admins (D-801).
  useEffect(() => {
    if (input.boot !== 'ready' || initStarted) return;
    initStarted = true;
    void push.initialize(pushChannelNames(getI18n().t)).then(() => {
      initDone = true;
      setInitialized(true);
    });
  }, [input.boot]);

  usePushRegistration({ signedIn: input.signedIn, initialized });

  useEffect(() => {
    return push.onOpen((data) => {
      void openFromPush(data, latest, heldNid);
    });
  }, []);

  useEffect(() => {
    if (presence === 'absent') {
      heldNid.current = null;
      return;
    }
    const nid = heldNid.current;
    if (!input.signedIn || nid === null) return;
    heldNid.current = null;
    void markRead(nid, latest);
  }, [input.signedIn, presence]);

  // The tap that started the app waits for the navigator, so it is not lost before the router exists.
  useEffect(() => {
    if (!initialized || !input.navigatorReady || input.boot !== 'ready' || launchHandled) return;
    launchHandled = true;
    void push.takeLaunchData().then(async (data) => {
      if (data !== null) await openFromPush(data, latest, heldNid);
    });
  }, [initialized, input.navigatorReady, input.boot]);
}

// Navigation never waits for E-NOTIF-02; a tap while signed out posts nothing, and a tap while Me
// is still loading posts once it has loaded.
async function openFromPush(
  data: PushData,
  latest: { readonly current: PushWiringInput },
  heldNid: { current: string | null },
): Promise<void> {
  const target = pushTarget(data);
  assertRouterPath(target);
  closeRunPlanSheet(target);
  router.push(target);
  if (data.nid === null) return;
  if (latest.current.signedIn) {
    await markRead(data.nid, latest);
    return;
  }
  if (getSessionPresence() === 'present') heldNid.current = data.nid;
}

async function markRead(nid: string, latest: { readonly current: PushWiringInput }): Promise<void> {
  const unread = await markPushRead(nid);
  if (unread !== null) latest.current.onUnreadChanged(unread);
}

/** Tests only. */
export function resetPushWiring(): void {
  initStarted = false;
  initDone = false;
  launchHandled = false;
}
