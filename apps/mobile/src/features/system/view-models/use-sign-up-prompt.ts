import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';

import { joinsOpenNow } from '@/lib/joins-open';
import { keepForSignIn } from '@/lib/pending-action';
import { useAssumedPresence } from '@/lib/session-state';
import {
  rememberSignUpMethod,
  setSignUpRequest,
  signUpRequest,
  useSignUpRequest,
} from '@/lib/sign-up-request';
import type { SignUpRequest } from '@/lib/sign-up-request';
import { auth } from '@/platform/auth';
import type { ProviderAvailability } from '@/platform/auth';
import { passkey } from '@/platform/passkey';
import { queryClient } from '@/platform/query-client';
import type { SignUpMethod, SignUpSubject } from '@/lib/view-models/sign-up.types';

import { readMeFromCache } from '../data/me';
import { runActionNow } from '../data/pending-action-runner';

/**
 * The longest a press waits to learn which providers this build offers. The prompt then opens with
 * what is known and keeps it, so no button moves under a finger.
 */
export const PROVIDERS_WAIT_MS = 400;

const NO_PROVIDERS: ProviderAvailability = { apple: false, google: false };

export type SignUpPromptModel = {
  /** False while the prompt closes: what it shows stays until it is gone. */
  open: boolean;
  action: SignUpRequest['action']['kind'];
  subject: SignUpSubject | null;
  providers: ProviderAvailability & { passkey: boolean };
  /** Whether a follow brings the discussion too. */
  joinsOpen: boolean;
  onClose: () => void;
  onMethod: (method: SignUpMethod) => void;
  onLogIn: () => void;
};

/** The providers of this build, or none when they do not answer in time. */
async function providersInTime(): Promise<ProviderAvailability> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ProviderAvailability>((resolve) => {
    timer = setTimeout(() => {
      resolve(NO_PROVIDERS);
    }, PROVIDERS_WAIT_MS);
  });
  try {
    return await Promise.race([auth.prepare(), late]);
  } catch {
    return NO_PROVIDERS;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the press is a follow that adds the subject's discussion to Chats: known to be open, not guessed. */
async function bringsDiscussion({ action }: SignUpRequest): Promise<boolean> {
  return (
    (action.kind === 'follow_office' || action.kind === 'follow_person') &&
    (await joinsOpenNow()) === true
  );
}

/** The prompt names a person even where its caller had no more than the handle in the action. */
function subjectOf({ action, subject }: SignUpRequest): SignUpSubject | null {
  if (subject !== null || !('handle' in action)) {
    return subject;
  }
  return { kind: 'person', title: `@${action.handle}`, detail: null, image: null };
}

function stopAsking(): void {
  setSignUpRequest(null);
}

/**
 * Keeps the press on the device and opens sign-in, with the way in when one was chosen. The prompt can
 * still be pressed while it fades out: only the first press counts.
 */
function goToSignIn(request: SignUpRequest, method: SignUpMethod | null): void {
  if (signUpRequest() !== request) return;
  stopAsking();
  rememberSignUpMethod(method);
  keepForSignIn(request.action, request.back);
}

/**
 * The one sign-up prompt of the app. A visitor is asked in place; a person with an account has their
 * press done at once; until it is known who is here, the press waits. Where nobody can say, the prompt
 * opens as for a visitor, and the press is done at once if an account answers after all. Null until the
 * first press.
 */
export function useSignUpPrompt(): SignUpPromptModel | null {
  const request = useSignUpRequest();
  const presence = useAssumedPresence();
  const path = usePathname();
  const [shown, setShown] = useState<{
    request: SignUpRequest;
    providers: ProviderAvailability;
    joinsOpen: boolean;
    path: string;
  } | null>(null);

  // The prompt belongs to the page it was asked on: Back takes it away with the page.
  useEffect(() => stopAsking, [path]);

  useEffect(() => {
    if (request === null || presence !== 'absent') return undefined;
    let current = true;
    void Promise.all([providersInTime(), bringsDiscussion(request)]).then(
      ([providers, joinsOpen]) => {
        if (current) setShown({ request, providers, joinsOpen, path });
      },
    );
    return () => {
      current = false;
    };
  }, [request, presence, path]);

  useEffect(() => {
    if (request === null || presence !== 'present') return;
    stopAsking();
    const client = queryClient.get();
    void runActionNow(request.action, request.back, readMeFromCache(client), client);
  }, [request, presence]);

  // Gone at once with its page, not faded out over the next one: a window that still stands takes the
  // focus back from the field of that page.
  if (shown === null || shown.path !== path) return null;
  const { request: asked, providers, joinsOpen } = shown;
  return {
    open: request === asked && presence === 'absent',
    action: asked.action.kind,
    subject: subjectOf(asked),
    providers: { ...providers, passkey: passkey.isSupported() },
    joinsOpen,
    onClose: stopAsking,
    onMethod: (method) => {
      goToSignIn(asked, method);
    },
    onLogIn: () => {
      goToSignIn(asked, null);
    },
  };
}
