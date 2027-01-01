import type { PasskeyAssertion, PasskeyRegistration } from '@citizenrun/shared';
import {
  addPasskey,
  cancelWayIn,
  provePasskey,
  removePasskey,
  removeSignInMethod,
  waitForWayIn,
} from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

// D-1231: the ways an account signs in, added and taken off by the person who is signed in.

export function postAddedPasskey(body: {
  challenge: string;
  credential: PasskeyRegistration;
  givesSecret: boolean | null;
}): Promise<Outcome<void>> {
  return attempt(() => addPasskey(body));
}

export function postTouch(body: {
  challenge: string;
  credential: PasskeyAssertion;
}): Promise<Outcome<void>> {
  return attempt(() => provePasskey(body));
}

/** D-1235: a new way in where every other one is lost; it works after a week. */
export function postWaitingWay(body: Parameters<typeof waitForWayIn>[0]): Promise<Outcome<void>> {
  return attempt(() => waitForWayIn(body));
}

export function deleteWaitingWay(): Promise<Outcome<void>> {
  return attempt(() => cancelWayIn());
}

export function deletePasskey(id: string): Promise<Outcome<void>> {
  return attempt(() => removePasskey(id));
}

export function deleteMethod(method: 'email' | 'google'): Promise<Outcome<void>> {
  return attempt(() => removeSignInMethod(method));
}
