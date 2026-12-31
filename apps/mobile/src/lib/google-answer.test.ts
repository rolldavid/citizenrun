import { afterEach, describe, expect, it } from 'vitest';

import {
  followGoogleAnswer,
  handConfirmed,
  handedToSignIn,
  handToSignIn,
  takeConfirmed,
} from './google-answer';
import type { GoogleAnswer } from './google-answer';

const ANSWER: GoogleAnswer = {
  intent: 'sign_in',
  back: null,
  confirms: null,
  nonce: 'n'.repeat(43),
  result: { kind: 'token', idToken: 'fixture-id-token' },
};

afterEach(() => {
  handToSignIn(null);
});

describe('the answer from Google', () => {
  it('stays on its way to the sign-in screen', () => {
    handToSignIn(ANSWER);
    followGoogleAnswer('/sign-in/google');
    followGoogleAnswer('/sign-in');
    expect(handedToSignIn()).toBe(ANSWER);
  });

  it.each(['/', '/explore', '/welcome'])('is dropped where the person went to %s', (path) => {
    handToSignIn(ANSWER);
    followGoogleAnswer(path);
    followGoogleAnswer('/sign-in');
    expect(handedToSignIn()).toBeNull();
  });
});

describe('what a sign-in at Google was made for', () => {
  const PATH = '/settings/account';

  afterEach(() => {
    handConfirmed(null);
  });

  it('is finished once, on the page that asked', () => {
    handConfirmed({ confirms: 'google', path: PATH });
    followGoogleAnswer('/sign-in/google');
    expect(takeConfirmed('/settings/delete-account')).toBeNull();
    followGoogleAnswer(PATH);
    expect(takeConfirmed(PATH)).toBe('google');
    expect(takeConfirmed(PATH)).toBeNull();
  });

  it('is dropped once another page is shown', () => {
    handConfirmed({ confirms: 'account', path: PATH });
    followGoogleAnswer('/explore');
    followGoogleAnswer(PATH);
    expect(takeConfirmed(PATH)).toBeNull();
  });
});
