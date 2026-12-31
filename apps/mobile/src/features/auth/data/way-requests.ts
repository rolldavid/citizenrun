import type { PasskeyAssertion, PasskeyRegistration } from '@citizenrun/shared';
import {
  addPasskey,
  provePasskey,
  removePasskey,
  removeSignInMethod,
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

export function deletePasskey(id: string): Promise<Outcome<void>> {
  return attempt(() => removePasskey(id));
}

export function deleteMethod(method: 'email' | 'google'): Promise<Outcome<void>> {
  return attempt(() => removeSignInMethod(method));
}
