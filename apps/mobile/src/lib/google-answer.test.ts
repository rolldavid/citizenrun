import { afterEach, describe, expect, it } from 'vitest';

import { followGoogleAnswer, handedToSignIn, handToSignIn } from './google-answer';
import type { GoogleAnswer } from './google-answer';

const ANSWER: GoogleAnswer = {
  intent: 'sign_in',
  back: null,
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
