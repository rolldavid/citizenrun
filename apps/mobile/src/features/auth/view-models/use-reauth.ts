import type { ErrorCode, SessionInfo } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { buildVariants, hidesAppleSignIn } from '@/lib/env';
import { currentPath, navigateTo } from '@/lib/navigation';

import { startSession } from '../data/session-start';

import type { ReauthViewModel } from './reauth.types';
import { useEmailCodeFlow } from './use-email-code-flow';
import { useLostPasskey } from './use-lost-passkey';
import { usePasskey } from './use-passkey';
import { useProviders } from './use-providers';
import type { ProviderAttempt } from './use-providers';

const NO_METHODS: ReauthViewModel['methods'] = [];

export type ReauthOptions = { confirms?: string | undefined; refusal?: ErrorCode | null };

export type Reauth = {
  vm: ReauthViewModel;
  /** Runs `action` now when `until` (Me.session.sensitiveActionsUntil) is in the future; else opens the sheet first. */
  run: (until: string | null, action: () => void) => void;
  /**
   * Opens the sheet and runs `action` once after a successful sign-in (a 403 recent_sign_in_required).
   * `confirms` tells the server what the sign-in is for, where only one made for it will do (D-1235);
   * `refusal` is said in the sheet, where the server wants a sign-in with another way.
   */
  openFor: (action: () => void, options?: ReauthOptions) => void;
};

/** The re-authentication sheet: a sign-in with intent 'reauth'. */
export function useReauth(): Reauth {
  const { me } = useMe();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [providerNotice, setProviderNotice] = useState<ReauthViewModel['notice']>(null);
  const held = useRef<(() => void) | null>(null);
  // It stays as the sheet closes, whose title is still seen.
  const [confirms, setConfirms] = useState<string | null>(null);

  const onVerified = (info: SessionInfo): void => {
    void (async () => {
      const started = await startSession(info, client);
      if (started === 'store_failed') {
        setProviderNotice({ code: 'generic', retryAfterSeconds: null });
        return;
      }
      const action = held.current;
      held.current = null;
      setOpen(false);
      action?.();
    })();
  };

  const flow = useEmailCodeFlow({ intent: 'reauth', confirms, onVerified });

  const onStart = (): void => {
    setProviderNotice(null);
  };
  const onAttempt = (attempt: ProviderAttempt): void => {
    switch (attempt.kind) {
      case 'session':
        onVerified(attempt.info);
        return;
      case 'refused':
        setProviderNotice({ code: attempt.code, retryAfterSeconds: attempt.retryAfterSeconds });
        return;
      case 'signupRequired':
        return;
    }
  };

  const hasPasskey = (me?.passkeyCount ?? 0) > 0;
  const [isPasskeyAsked, setPasskeyAsked] = useState(false);
  const passkeys = usePasskey({
    intent: 'reauth',
    confirms,
    enabled: open && hasPasskey,
    onStart: () => {
      setPasskeyAsked(true);
      onStart();
    },
    onEnded: () => {
      setPasskeyAsked(false);
    },
    onAttempt,
    // The window was closed, or another account's passkey was touched.
    onChoose: setProviderNotice,
  });

  const providers = useProviders({
    intent: 'reauth',
    confirms,
    enabled: open,
    disabled: flow.email.status === 'sending' || isPasskeyAsked,
    // Google's own page leads back to this one, where the person presses again what they wanted.
    back: currentPath,
    onStart,
    onEnded: () => undefined,
    onAttempt,
  });

  const close = (): void => {
    setOpen(false);
    passkeys.stop();
    held.current = null;
    flow.close();
  };

  // A new way in was asked for: the page of the ways in says from when it works.
  const lost = useLostPasskey({
    me,
    onAsked: () => {
      close();
      navigateTo('/settings/account');
    },
  });

  const openFor = (action: () => void, options: ReauthOptions = {}): void => {
    held.current = action;
    setConfirms(options.confirms ?? null);
    flow.close();
    lost.stop();
    const refusal = options.refusal ?? null;
    setProviderNotice(refusal === null ? null : { code: refusal, retryAfterSeconds: null });
    setOpen(true);
  };

  const run = (until: string | null, action: () => void): void => {
    if (until !== null && Date.parse(until) > Date.now()) {
      action();
      return;
    }
    openFor(action);
  };

  const methods =
    me === null
      ? NO_METHODS
      : me.signInMethods.filter((method) => method !== 'email' || me.email !== null);

  const notice: ReauthViewModel['notice'] =
    providerNotice ??
    (flow.refusal !== null
      ? { code: flow.refusal, retryAfterSeconds: null }
      : flow.email.errorCode !== null
        ? { code: flow.email.errorCode, retryAfterSeconds: flow.email.retryAfterSeconds }
        : null);

  return {
    vm: {
      open,
      methods,
      emailStatus: flow.email.status,
      onPasskey: hasPasskey && passkeys.offered ? passkeys.signIn : null,
      onSendCode: () => {
        const email = me?.email ?? null;
        if (email === null) return;
        setProviderNotice(null);
        flow.sendTo(email);
      },
      onClose: close,
      confirms,
      onLost: lost.begin,
      lost: lost.vm,
      providersBusy: providers.busy || isPasskeyAsked,
      // D-455: before any other rule
      appleButton: hidesAppleSignIn(buildVariants) ? null : providers.appleButton,
      googleButton: providers.googleButton,
      notice,
      code: flow.code,
    },
    run,
    openFor,
  };
}
