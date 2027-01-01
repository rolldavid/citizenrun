import type { Me } from '@citizenrun/shared';
import { useState } from 'react';

import { useMe } from '@/features/system';
import { failureCode } from '@/lib/view-models/query';
import type { ApiFailure } from '@/lib/view-models/query';
import { passkey } from '@/platform/passkey';

import { retryAfterOf } from '../data/sign-in-requests';
import { postWaitingWay } from '../data/way-requests';

import { createChallengeKeeper } from './passkey-challenge';
import type { LostPasskeyViewModel } from './reauth.types';
import { useCodeFlow } from './use-email-code-flow';

type Notice = LostPasskeyViewModel['notice'];

const GENERIC = { code: 'generic', retryAfterSeconds: null } as const;

function noticeOf(failure: ApiFailure): Notice {
  return { code: failureCode(failure), retryAfterSeconds: retryAfterOf(failure) };
}

/** Passkeys alone sign this person in, and no new way in waits already (D-1235). */
export function mayHaveLostAll(
  me: Pick<Me, 'email' | 'signInMethods' | 'passkeyCount' | 'waitingWayIn'>,
): boolean {
  return (
    me.passkeyCount > 0 &&
    me.email === null &&
    me.signInMethods.length === 0 &&
    me.waitingWayIn === null
  );
}

/** "I lost my passkey": a new passkey or an address, which signs in after a week (D-1235). */
export function useLostPasskey({ me, onAsked }: { me: Me | null; onAsked: () => void }): {
  /** Null where the account has another way in. */
  begin: (() => void) | null;
  stop: () => void;
  vm: LostPasskeyViewModel | null;
} {
  const { source } = useMe();
  const [isOpen, setOpen] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [challenges] = useState(() => createChallengeKeeper('add'));
  const [canMakeOne] = useState(() => passkey.isSupported());

  const done = (): void => {
    void Promise.resolve(source.refetch()).then(onAsked);
  };
  const flow = useCodeFlow({ takesAddress: true, verify: postWaitingWay, onVerified: done });

  const makeOne = async (username: string | null): Promise<void> => {
    const asked = await challenges.take();
    if (!asked.ok) {
      setNotice(noticeOf(asked.failure));
      return;
    }
    const made = await passkey.make(asked.value, username);
    if (made.kind !== 'made') {
      if (made.kind !== 'closed') setNotice(GENERIC);
      return;
    }
    const { credential, givesSecret } = made;
    const { challenge } = asked.value;
    const answer = await postWaitingWay({ challenge, credential, givesSecret });
    if (answer.ok) done();
    else setNotice(noticeOf(answer.failure));
  };

  const onPasskey = (): void => {
    if (isBusy) return;
    setBusy(true);
    setNotice(null);
    void makeOne(me?.handle ?? null).then(() => {
      setBusy(false);
    });
  };

  return {
    begin:
      me !== null && mayHaveLostAll(me)
        ? () => {
            if (canMakeOne) challenges.prepare();
            setNotice(null);
            setOpen(true);
          }
        : null,
    stop: () => {
      setOpen(false);
      flow.close();
    },
    vm: isOpen
      ? {
          stage: flow.stage === 'closed' ? 'choose' : flow.stage,
          onPasskey: canMakeOne ? onPasskey : null,
          onEmail: flow.open,
          email: flow.email,
          code: flow.code,
          busy: isBusy,
          notice: flow.refusal === null ? notice : { code: flow.refusal, retryAfterSeconds: null },
        }
      : null,
  };
}
