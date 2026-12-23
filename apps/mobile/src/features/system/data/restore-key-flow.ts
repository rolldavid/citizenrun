import { CreateRestoreKeyBodySchema, RestoreSessionBodySchema } from '@citizenrun/shared';
import type { ErrorCode, SessionInfo } from '@citizenrun/shared';
import {
  createAuthNonce,
  createRestoreKey,
  restoreSession as postRestore,
} from '@citizenrun/shared/api';

import { attempt, failureCode } from '@/lib/view-models/query';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { session } from '@/platform/session';

import { writeMeToCache } from './me';

// What the Android restore key does (D-1078). session-restore.ts loads this file only where the
// platform has such a key, so no web page carries it.

/** The longest the splash screen waits for the probe, the nonce, the signature and the sign-in together. */
export const RESTORE_TIMEOUT_MS = 8_000;

/** The server will never take this key: it goes. After any other failure it stays for the next cold start. */
const REFUSALS: ReadonlySet<ErrorCode> = new Set(['identity_token_invalid', 'account_deleting']);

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
  const answer = await attempt(() => postRestore(body.data, { signal }));
  if (answer.ok) return { kind: 'restored', info: answer.value };
  return REFUSALS.has(failureCode(answer.failure)) ? { kind: 'refused' } : KEPT;
}

/** Signs in with this phone's key (E-AUTH-13) and answers whether a session began. Never rejects. */
export async function restoreWithKey(rpId: string): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<Exchange>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(KEPT);
    }, RESTORE_TIMEOUT_MS);
  });
  const outcome = await Promise.race([exchangeKey(rpId, controller.signal), expired]);
  clearTimeout(timer);
  if (outcome.kind === 'refused') void restoreKey.clear();
  if (outcome.kind !== 'restored' || outcome.info.token === null) return false;
  try {
    await session.adopt({ token: outcome.info.token, expiresAt: outcome.info.expiresAt });
  } catch {
    return false;
  }
  writeMeToCache(queryClient.get(), outcome.info.me);
  return true;
}

/**
 * Makes this device's key and gives it to the server (E-AUTH-12), one try. `signal` stops it when the
 * session is over: the key is then neither made after the clear, nor sent with a later session's
 * token, nor marked. Never rejects.
 */
export async function makeKey(rpId: string, signal: AbortSignal): Promise<void> {
  const nonce = await requestChallenge(signal);
  if (nonce === null) return;
  const key = await restoreKey.create({ challenge: nonce, rpId });
  if (key.kind !== 'created' || isStopped(signal)) return;
  const body = CreateRestoreKeyBodySchema.safeParse({
    nonce,
    credential: parseJson(key.responseJson),
  });
  if (!body.success) return;
  const stored = await attempt(() => createRestoreKey(body.data, { signal }));
  if (stored.ok && !isStopped(signal)) restoreKey.setRegistered(true);
}
