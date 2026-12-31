import { GOOGLE_RETURN } from '@citizenrun/shared';

import type { GoogleRedirect, GoogleSignInResult } from './types';

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const MISMATCH: GoogleSignInResult = { kind: 'failed', code: 'auth.state_mismatch' };

/** The address of Google's page that asks which account, and answers with an identity token. */
export function googleAuthorizeUrl(
  request: GoogleRedirect & { clientId: string; origin: string },
): string {
  const query = new URLSearchParams({
    client_id: request.clientId,
    redirect_uri: request.origin + GOOGLE_RETURN.path,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce: request.nonceHash,
    state: request.state,
    prompt: 'select_account',
  });
  return `${AUTHORIZE}?${query.toString()}`;
}

/** The nonce a token says it was made for. The server checks the token itself. */
function nonceIn(idToken: string): string | null {
  try {
    const body = (idToken.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/');
    const claims: unknown = JSON.parse(atob(body));
    const nonce: unknown =
      typeof claims === 'object' && claims !== null ? Reflect.get(claims, 'nonce') : null;
    return typeof nonce === 'string' ? nonce : null;
  } catch {
    return null;
  }
}

/** What Google wrote behind the `#`: a token only for the sign-in this browser itself has started. */
export function readGoogleReturn(
  fragment: string,
  sent: GoogleRedirect | null,
): GoogleSignInResult {
  const answer = new URLSearchParams(fragment.replace(/^#/, ''));
  if (sent === null || answer.get('state') !== sent.state) return MISMATCH;
  const error = answer.get('error');
  if (error === 'access_denied') return { kind: 'cancelled' };
  if (error !== null) return { kind: 'failed', code: 'auth.provider_error' };
  const idToken = answer.get('id_token') ?? '';
  if (idToken === '') return { kind: 'failed', code: 'auth.no_token' };
  return nonceIn(idToken) === sent.nonceHash ? { kind: 'token', idToken } : MISMATCH;
}
