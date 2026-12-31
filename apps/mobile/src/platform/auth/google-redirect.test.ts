import { describe, expect, it } from 'vitest';

import { googleAuthorizeUrl, readGoogleReturn } from './google-redirect';

const SENT = { nonceHash: 'fixture-hash', state: 'fixture-state' };

function tokenFor(claims: unknown): string {
  const body = btoa(JSON.stringify(claims))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  return `head.${body}.signature`;
}

const TOKEN = tokenFor({ nonce: SENT.nonceHash, name: 'Fixture >>> Person???' });
const MISMATCH = { kind: 'failed', code: 'auth.state_mismatch' };

describe('googleAuthorizeUrl', () => {
  it('asks for an identity token and nothing else, with the nonce and the state', () => {
    const url = new URL(
      googleAuthorizeUrl({
        ...SENT,
        clientId: 'fixture-web.apps.googleusercontent.com',
        origin: 'https://app.example.test',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'fixture-web.apps.googleusercontent.com',
      redirect_uri: 'https://app.example.test/sign-in/google',
      response_type: 'id_token',
      scope: 'openid email profile',
      nonce: 'fixture-hash',
      state: 'fixture-state',
      prompt: 'select_account',
    });
  });
});

describe('readGoogleReturn', () => {
  it('takes a token made for the sign-in this browser has started', () => {
    expect(readGoogleReturn(`#id_token=${TOKEN}&state=fixture-state&authuser=0`, SENT)).toEqual({
      kind: 'token',
      idToken: TOKEN,
    });
  });

  it('takes none with another state, with none, or where nothing was started', () => {
    for (const fragment of [
      `#id_token=${TOKEN}&state=other`,
      `#id_token=${TOKEN}`,
      `#id_token=${TOKEN}&state=`,
    ]) {
      expect(readGoogleReturn(fragment, SENT), fragment).toEqual(MISMATCH);
    }
    expect(readGoogleReturn(`#id_token=${TOKEN}&state=fixture-state`, null)).toEqual(MISMATCH);
  });

  it('takes no token made for another nonce, or that names none', () => {
    for (const token of [
      tokenFor({ nonce: 'other-hash' }),
      tokenFor({}),
      tokenFor(null),
      'no-token',
      'a.!!.b',
    ]) {
      expect(readGoogleReturn(`#id_token=${token}&state=fixture-state`, SENT), token).toEqual(
        MISMATCH,
      );
    }
  });

  it('tells a person who changed their mind from a refusal and from an empty answer', () => {
    expect(readGoogleReturn('#error=access_denied&state=fixture-state', SENT)).toEqual({
      kind: 'cancelled',
    });
    expect(readGoogleReturn('#error=invalid_request&state=fixture-state', SENT)).toEqual({
      kind: 'failed',
      code: 'auth.provider_error',
    });
    expect(readGoogleReturn('#state=fixture-state', SENT)).toEqual({
      kind: 'failed',
      code: 'auth.no_token',
    });
  });
});
