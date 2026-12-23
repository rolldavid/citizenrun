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
  RESTORE_KEY_RP_ID,
  SESSION_ABSOLUTE_MAX_MS,
} from '@citizenrun/shared';
import type { CreateRestoreKeyBody, RestoreSessionBody } from '@citizenrun/shared';
import { and, eq, gt } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { consumeNonce, findUsableNonce } from './nonces.ts';
import { createSession } from './sessions.ts';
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

// A credential made over another challenge is a nonce problem, not a dead key.
async function requireChallenge(clientDataJSON: string, rawNonce: string): Promise<void> {
  const clientData = await checked(() => decodeClientDataJSON(clientDataJSON));
  if (clientData.challenge !== rawNonce) {
    throw new ApiError('nonce_invalid');
  }
}

/**
 * The id and public key of a newly made key: `webauthn.create` over the nonce, for the relying party,
 * from an accepted app signature, ES256 and with no attestation. User verification is not asked for:
 * no one touches the phone. Throws `nonce_invalid` or `identity_token_invalid`.
 */
export async function verifyNewRestoreKey(
  config: RestoreKeyConfig,
  credential: CreateRestoreKeyBody['credential'],
  rawNonce: string,
): Promise<{ credentialId: string; publicKey: Uint8Array }> {
  const { id, type, response } = credential;
  await requireChallenge(response.clientDataJSON, rawNonce);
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
      expectedOrigin: config.origins,
      expectedRPID: config.rpId,
      requireUserVerification: false,
      supportedAlgorithmIDs: [COSEALG.ES256],
    });
  });
  if (!result.verified || result.registrationInfo.credential.id !== id) {
    throw new ApiError('identity_token_invalid');
  }
  return { credentialId: id, publicKey: result.registrationInfo.credential.publicKey };
}

/**
 * Checks a restore key's signature with its stored public key: `webauthn.get` over the nonce, for the
 * relying party, from an accepted app signature. Throws `nonce_invalid` or `identity_token_invalid`.
 */
export async function verifyRestoreSignature(
  config: RestoreKeyConfig,
  credential: RestoreSessionBody['credential'],
  rawNonce: string,
  publicKey: Uint8Array,
): Promise<void> {
  const { id, type, response } = credential;
  await requireChallenge(response.clientDataJSON, rawNonce);
  const { verified } = await checked(() =>
    verifyAuthenticationResponse({
      response: { id, rawId: id, type, response, clientExtensionResults: {} },
      expectedChallenge: rawNonce,
      expectedOrigin: config.origins,
      expectedRPID: config.rpId,
      credential: { id, publicKey: new Uint8Array(publicKey), counter: NO_COUNTER },
      requireUserVerification: false,
    }),
  );
  if (!verified) {
    throw new ApiError('identity_token_invalid');
  }
}

/**
 * E-AUTH-12: stores the restore key of the session, in place of the one it had. A credential id that
 * another session holds is refused, never taken over. Never logs the nonce or the credential.
 */
export async function createRestoreKey(
  deps: Deps,
  env: ApiEnv,
  input: { body: CreateRestoreKeyBody; viewer: Viewer; platform: Platform },
): Promise<void> {
  const config = requireConfig(env);
  const { nonce, credential } = input.body;
  const { sessionId } = input.viewer;
  const secretHash = await requireAndroidNonce(deps, nonce, [
    input.platform,
    input.viewer.platform,
  ]);
  const key = await verifyNewRestoreKey(config, credential, nonce);

  await deps.db.transaction(async (tx) => {
    if (!(await consumeNonce(tx, secretHash))) {
      throw new ApiError('nonce_invalid');
    }
    // A logout that ran since the request began has ended the session, so there is nothing to restore.
    const [session] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .for('update');
    if (session === undefined) {
      throw new ApiError('unauthenticated');
    }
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
  await verifyRestoreSignature(config, credential, nonce, key.publicKey);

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
    });
  });
  return { userId: key.userId, session };
}
