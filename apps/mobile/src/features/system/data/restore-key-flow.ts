import {
  asSession,
  CreateRestoreKeyBodySchema,
  RestoreSessionBodySchema,
} from '@citizenrun/shared';
import type { ErrorCode, SessionInfo } from '@citizenrun/shared';
import {
  createAuthNonce,
  createRestoreKey,
  logout,
  restoreSession as postRestore,
} from '@citizenrun/shared/api';

import { attempt, failureCode } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { session } from '@/platform/session';

import { adoptMe } from './me';

// What the Android restore key does (D-1078). session-restore.ts loads this file only where the
// platform has such a key, so no web page carries it.

/** The longest the splash screen waits for the probe, the nonce, the signature and the sign-in together. */
export const RESTORE_TIMEOUT_MS = 8_000;

/** The server will never take this key: it goes. After any other failure it stays for the next cold start. */
const REFUSALS: ReadonlySet<ErrorCode> = new Set(['identity_token_invalid', 'account_deleting']);

/** How long the end of a session this app did not take may last. Nobody waits for it. */
const END_TIMEOUT_MS = 5_000;

type Exchange = { kind: 'restored'; info: SessionInfo } | { kind: 'refused' } | { kind: 'kept' };

const KEPT: Exchange = { kind: 'kept' };

/** Read again after each await: a narrowed `signal.aborted` would keep its first answer. */
function isStopped(signal: AbortSignal): boolean {
  return signal.aborted;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Ends the session of `token`, which this app received and does not take. Best effort. The request speaks
 * for that session alone: one the person has signed in to since stays, whatever the answer.
 */
async function endUntaken(token: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, END_TIMEOUT_MS);
  await attempt(() => logout({}, { ...asSession(token), signal: controller.signal }));
  clearTimeout(timer);
}

/** The nonce of E-AUTH-03, as issued: it is the challenge the key signs. Null without one, or once stopped. */
async function requestChallenge(signal: AbortSignal): Promise<string | null> {
  const issued = await attempt(() => createAuthNonce({}, { signal }));
  return issued.ok && !isStopped(signal) ? issued.value.nonce : null;
}

async function exchangeKey(rpId: string, signal: AbortSignal): Promise<Exchange> {
  // Without a key, a new install ends here and never waits on the network.
  const probe = await restoreKey.probe(rpId);
  if (probe.kind !== 'found') return KEPT;
  const nonce = await requestChallenge(signal);
  if (nonce === null) return KEPT;
  const key = await restoreKey.get({ challenge: nonce, rpId });
  if (key.kind !== 'found' || isStopped(signal)) return KEPT;
  const body = RestoreSessionBodySchema.safeParse({
    nonce,
    credential: parseJson(key.responseJson),
  });
  if (!body.success) return KEPT;
  // Not stopped at the 8 seconds: only its answer holds the token that ends a session nobody waits for.
  const answer = await attempt(() => postRestore(body.data));
  if (answer.ok) return { kind: 'restored', info: answer.value };
  return REFUSALS.has(failureCode(answer.failure)) ? { kind: 'refused' } : KEPT;
}

/** Signs in with this phone's key (E-AUTH-13) and answers whether a session began. Never rejects. */
export async function restoreWithKey(rpId: string): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, RESTORE_TIMEOUT_MS);
  });
  const exchange = exchangeKey(rpId, controller.signal);
  const outcome = await Promise.race([exchange, expired]);
  clearTimeout(timer);
  if (outcome === null) {
    void exchange.then((late) => {
      if (late.kind === 'restored' && late.info.token !== null) void endUntaken(late.info.token);
    });
    return false;
  }
  if (outcome.kind === 'refused') void restoreKey.clear();
  if (outcome.kind !== 'restored' || outcome.info.token === null) return false;
  try {
    const { token, mark, expiresAt, me } = outcome.info;
    await session.adopt({
      token,
      mark,
      expiresAt,
      person: { id: me.id, signedInAt: me.session.authenticatedAt },
    });
  } catch {
    void endUntaken(outcome.info.token);
    return false;
  }
  adoptMe(queryClient.get(), outcome.info.me);
  return true;
}

/**
 * Makes this device's key and gives it to the server (E-AUTH-12), one try. `signal` stops it when the
 * session is over: the key is then neither made after the clear, nor sent with a later session's
 * token, nor marked. A phone that makes no keys and a session too old for one (D-1081) are final: they
 * are marked, and nothing is shown. Any other failure waits for the next cold start. Never rejects.
 */
export async function makeKey(rpId: string, signal: AbortSignal): Promise<void> {
  const nonce = await requestChallenge(signal);
  if (nonce === null) return;
  const key = await restoreKey.create({ challenge: nonce, rpId });
  if (isStopped(signal)) return;
  // While a clear is pending, `unsupported` may only mean that the clear cannot run now.
  if (key.kind === 'unsupported' && !restoreKey.isClearPending()) restoreKey.setGivenUp(true);
  if (key.kind !== 'created') return;
  const body = CreateRestoreKeyBodySchema.safeParse({
    nonce,
    credential: parseJson(key.responseJson),
  });
  if (!body.success) return;
  const stored = await attempt(() => createRestoreKey(body.data, { signal }));
  if (isStopped(signal)) return;
  if (stored.ok) restoreKey.setRegistered(true);
  else if (failureCode(stored.failure) === 'recent_sign_in_required') restoreKey.setGivenUp(true);
}
