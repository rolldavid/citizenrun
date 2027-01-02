import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import {
  COSEALG,
  decodeAttestationObject,
  decodeClientDataJSON,
  isoBase64URL,
} from '@simplewebauthn/server/helpers';
import { restoreCredentials, sessions, users } from '@citizenrun/db';
import {
  ADMIN_RECENT_SIGNIN_MS,
  ApiError,
  RESTORE_KEY_CREATE_WINDOW_MS,
  RESTORE_KEY_RP_ID,
  SESSION_ABSOLUTE_MAX_MS,
} from '@citizenrun/shared';
import type { CreateRestoreKeyBody, Logger, RestoreSessionBody } from '@citizenrun/shared';
import { and, eq, gt } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { consumeNonce, findUsableNonce } from './nonces.ts';
import { createSession, deleteSession } from './sessions.ts';
import type { NewSession } from './sessions.ts';

const ANDROID: Platform = 'android';
// The counter of a restore key is always 0: it is backed up, so it never counts its uses.
const NO_COUNTER = 0;
const NO_ATTESTATION = 'none';

/** What a restore key is checked against: its relying party and the app signatures that may use it. */
export type RestoreKeyConfig = { rpId: string; origins: string[] };

/**
 * The relying party id and one `android:apk-key-hash:` origin per certificate of
 * ANDROID_CERT_FINGERPRINTS; null while the brand has no domain or no certificate is set.
 */
export function restoreKeyConfig(env: ApiEnv): RestoreKeyConfig | null {
  const fingerprints = env.ANDROID_CERT_FINGERPRINTS;
  if (RESTORE_KEY_RP_ID === null || fingerprints === null || fingerprints.length === 0) {
    return null;
  }
  return {
    rpId: RESTORE_KEY_RP_ID,
    origins: fingerprints.map(
      (fingerprint) =>
        `android:apk-key-hash:${Buffer.from(fingerprint.replaceAll(':', ''), 'hex').toString('base64url')}`,
    ),
  };
}

function requireConfig(env: ApiEnv): RestoreKeyConfig {
  const config = restoreKeyConfig(env);
  if (config === null) {
    throw new ApiError('provider_not_configured');
  }
  return config;
}

// The stored hash of a live nonce that an Android client asked for, when this request comes from one.
async function requireAndroidNonce(
  deps: Deps,
  rawNonce: string,
  platforms: readonly Platform[],
): Promise<string> {
  const usable = await findUsableNonce(deps.db, rawNonce);
  if (usable?.platform !== ANDROID || platforms.some((platform) => platform !== ANDROID)) {
    throw new ApiError('nonce_invalid');
  }
  return usable.secretHash;
}

// Runs a WebAuthn check: anything it throws means the credential cannot be used. The library's
// messages repeat the signed values, so none of them is kept or logged.
async function checked<T>(check: () => T | Promise<T>): Promise<T> {
  try {
    return await check();
  } catch {
    throw new ApiError('identity_token_invalid');
  }
}

// The origin the credential names, not yet accepted. A credential made over another challenge is a nonce
// problem, not a dead key.
async function claimedOrigin(clientDataJSON: string, rawNonce: string): Promise<string> {
  const { challenge, origin } = await checked(() => decodeClientDataJSON(clientDataJSON));
  if (challenge !== rawNonce) {
    throw new ApiError('nonce_invalid');
  }
  if (typeof origin !== 'string') {
    throw new ApiError('identity_token_invalid');
  }
  return origin;
}

// Runs only once everything else about the credential is checked. For a restore that includes the
// signature, so a forged credential never gets this far. A new key is not signed: whoever holds a session
// and a nonce can name any origin here, and gets the same answer. An origin outside the list otherwise
// points at a wrong ANDROID_CERT_FINGERPRINTS: the answer is the one of an unset list, on which the app
// keeps its key, and the log says so without naming the origin.
function requireAcceptedOrigin(config: RestoreKeyConfig, origin: string, log: Logger): void {
  if (!config.origins.includes(origin)) {
    log.warn('auth.restore_origin_not_accepted');
    throw new ApiError('provider_not_configured');
  }
}

/**
 * The id and public key of a newly made key: `webauthn.create` over the nonce, for the relying party,
 * from an accepted app signature, ES256 and with no attestation. User verification is not asked for:
 * no one touches the phone. Throws `nonce_invalid`, `identity_token_invalid`, or
 * `provider_not_configured` when only the app signature is not an accepted one.
 */
export async function verifyNewRestoreKey(
  config: RestoreKeyConfig,
  credential: CreateRestoreKeyBody['credential'],
  rawNonce: string,
  log: Logger,
): Promise<{ credentialId: string; publicKey: Uint8Array }> {
  const { id, type, response } = credential;
  const origin = await claimedOrigin(response.clientDataJSON, rawNonce);
  const result = await checked(() => {
    // Every other format carries certificates, whose revocation lists the library would fetch from an
    // address the client chose. A restore key is made with no attestation.
    const attestation = decodeAttestationObject(isoBase64URL.toBuffer(response.attestationObject));
    if (attestation.get('fmt') !== NO_ATTESTATION) {
      throw new Error('The key carries an attestation.');
    }
    return verifyRegistrationResponse({
      response: { id, rawId: id, type, response, clientExtensionResults: {} },
      expectedChallenge: rawNonce,
      expectedOrigin: origin,
      expectedRPID: config.rpId,
      requireUserVerification: false,
      supportedAlgorithmIDs: [COSEALG.ES256],
    });
  });
  if (!result.verified || result.registrationInfo.credential.id !== id) {
    throw new ApiError('identity_token_invalid');
  }
  requireAcceptedOrigin(config, origin, log);
  return { credentialId: id, publicKey: result.registrationInfo.credential.publicKey };
}

/**
 * Checks a restore key's signature with its stored public key: `webauthn.get` over the nonce, for the
 * relying party, from an accepted app signature. Throws `nonce_invalid`, `identity_token_invalid`, or
 * `provider_not_configured` when the signature holds and only the app signature is not an accepted one.
 */
export async function verifyRestoreSignature(
  config: RestoreKeyConfig,
  credential: RestoreSessionBody['credential'],
  rawNonce: string,
  publicKey: Uint8Array,
  log: Logger,
): Promise<void> {
  const { id, type, response } = credential;
  const origin = await claimedOrigin(response.clientDataJSON, rawNonce);
  const { verified } = await checked(() =>
    verifyAuthenticationResponse({
      response: { id, rawId: id, type, response, clientExtensionResults: {} },
      expectedChallenge: rawNonce,
      expectedOrigin: origin,
      expectedRPID: config.rpId,
      credential: { id, publicKey: new Uint8Array(publicKey), counter: NO_COUNTER },
      requireUserVerification: false,
    }),
  );
  if (!verified) {
    throw new ApiError('identity_token_invalid');
  }
  requireAcceptedOrigin(config, origin, log);
}

// D-1081: a session stores a key only near its own creation, which no request moves. `authenticated_at`
// would not do: a restore dates it back.
function requireNewSession(session: { createdAt: Date } | undefined, now: Date): void {
  // A logout that ran since the request began has ended the session, so there is nothing to restore.
  if (session === undefined) {
    throw new ApiError('unauthenticated');
  }
  if (now.getTime() - session.createdAt.getTime() > RESTORE_KEY_CREATE_WINDOW_MS) {
    throw new ApiError('recent_sign_in_required');
  }
}

/**
 * E-AUTH-12: stores the restore key of the session, in place of the one it had, within 24 hours of the
 * session's creation (D-1081). A credential id that another session holds is refused, never taken over.
 * Never logs the nonce or the credential.
 */
export async function createRestoreKey(
  deps: Deps,
  env: ApiEnv,
  input: { body: CreateRestoreKeyBody; viewer: Viewer; platform: Platform; now: Date },
): Promise<void> {
  const { now } = input;
  const { nonce, credential } = input.body;
  const { sessionId } = input.viewer;
  // First, so an app that a missing certificate or another refusal makes try again hears the final answer
  // once the 24 hours are over. The transaction below decides.
  // index: sessions_pkey
  const [current] = await deps.db
    .select({ createdAt: sessions.createdAt })
    .from(sessions)
    .where(eq(sessions.id, sessionId));
  requireNewSession(current, now);
  const config = requireConfig(env);
  const secretHash = await requireAndroidNonce(deps, nonce, [
    input.platform,
    input.viewer.platform,
  ]);
  const key = await verifyNewRestoreKey(config, credential, nonce, deps.logger);

  await deps.db.transaction(async (tx) => {
    if (!(await consumeNonce(tx, secretHash))) {
      throw new ApiError('nonce_invalid');
    }
    const [session] = await tx
      .select({ createdAt: sessions.createdAt })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .for('update');
    requireNewSession(session, now);
    // index: restore_credentials_session_id_key
    await tx.delete(restoreCredentials).where(eq(restoreCredentials.sessionId, sessionId));
    // index: restore_credentials_pkey
    const stored = await tx
      .insert(restoreCredentials)
      .values({ credentialId: key.credentialId, sessionId, publicKey: key.publicKey })
      .onConflictDoNothing({ target: restoreCredentials.credentialId })
      .returning({ credentialId: restoreCredentials.credentialId });
    if (stored.length === 0) {
      throw new ApiError('identity_token_invalid');
    }
  });
}

/**
 * E-AUTH-13: signs the user of a restore key in with a session of its own. The session that made the
 * key must still be live. The new one is not a recent sign-in: it keeps the age of the last real one,
 * and at least the 12 hours that close the admin gate, and a real one of over 365 days ago restores
 * nothing. Promotes no admin. Never logs the nonce, the credential or the session token.
 */
export async function restoreSession(
  deps: Deps,
  env: ApiEnv,
  input: { body: RestoreSessionBody; platform: Platform; now: Date },
): Promise<{ userId: string; session: NewSession }> {
  const config = requireConfig(env);
  const { now } = input;
  const { nonce, credential } = input.body;
  const { id } = credential;
  const secretHash = await requireAndroidNonce(deps, nonce, [input.platform]);
  // Before the lookup, so the answer to another challenge does not tell whether the id is stored.
  await claimedOrigin(credential.response.clientDataJSON, nonce);

  // index: restore_credentials_pkey
  const [key] = await deps.db
    .select({
      publicKey: restoreCredentials.publicKey,
      sessionId: restoreCredentials.sessionId,
      userId: sessions.userId,
    })
    .from(restoreCredentials)
    .innerJoin(sessions, eq(sessions.id, restoreCredentials.sessionId))
    .where(eq(restoreCredentials.credentialId, id));
  if (key === undefined) {
    throw new ApiError('identity_token_invalid');
  }
  await verifyRestoreSignature(config, credential, nonce, key.publicKey, deps.logger);

  const session = await deps.db.transaction(async (tx) => {
    if (!(await consumeNonce(tx, secretHash))) {
      throw new ApiError('nonce_invalid');
    }
    // The user's row first, as every path that ends all sessions does: a logout everywhere or a
    // deletion either sees the new session or is seen here.
    const [user] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, key.userId))
      .for('no key update');
    if (user?.status === 'deleting') {
      throw new ApiError('account_deleting');
    }
    const [source] = await tx
      .select({ authenticatedAt: sessions.authenticatedAt })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, key.sessionId),
          gt(sessions.expiresAt, now),
          gt(sessions.createdAt, new Date(now.getTime() - SESSION_ABSOLUTE_MAX_MS)),
        ),
      )
      .for('update');
    // The session may have made another key while this request waited for its row.
    const [current] = await tx
      .select({ sessionId: restoreCredentials.sessionId })
      .from(restoreCredentials)
      .where(
        and(
          eq(restoreCredentials.credentialId, id),
          eq(restoreCredentials.sessionId, key.sessionId),
        ),
      );
    if (source === undefined || current === undefined) {
      throw new ApiError('identity_token_invalid');
    }
    const signedInAt = source.authenticatedAt.getTime();
    if (now.getTime() - signedInAt > SESSION_ABSOLUTE_MAX_MS) {
      throw new ApiError('identity_token_invalid');
    }
    return createSession(tx, {
      userId: key.userId,
      platform: ANDROID,
      now,
      authenticatedAt: new Date(Math.min(signedInAt, now.getTime() - ADMIN_RECENT_SIGNIN_MS)),
      enqueue: enqueueOf(deps),
    });
  });
  return { userId: key.userId, session };
}

/**
 * Ends a restored session whose token never reached the phone, because the answer could not be made.
 * Best effort: a failure is logged and the session is left to its expiry.
 */
export async function endUnansweredSession(deps: Deps, sessionId: string): Promise<void> {
  try {
    await deps.db.transaction((tx) => deleteSession(tx, sessionId, { enqueue: enqueueOf(deps) }));
  } catch {
    deps.logger.warn('auth.restore_session_left');
  }
}
