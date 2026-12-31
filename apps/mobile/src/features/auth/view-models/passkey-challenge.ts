import { PASSKEY_CHALLENGE_TTL_MS } from '@citizenrun/shared';
import type { PasskeyChallenge, PasskeyPurpose } from '@citizenrun/shared';

import type { Outcome } from '@/lib/view-models/query';

import { requestPasskeyChallenge } from '../data/sign-in-requests';

/** A challenge is used only while the person has at least as long again to answer it. */
const GOOD_FOR_MS = PASSKEY_CHALLENGE_TTL_MS / 2;

export type ChallengeKeeper = {
  /** Asks for one ahead of the press: a browser opens its window only for a press that is fresh. */
  prepare: () => void;
  /** The one that is there, or a new one. Each is good once. */
  take: () => Promise<Outcome<PasskeyChallenge>>;
};

export function createChallengeKeeper(purpose: PasskeyPurpose): ChallengeKeeper {
  let kept: { answer: Promise<Outcome<PasskeyChallenge>>; askedAt: number } | null = null;

  function isGood(): boolean {
    return kept !== null && Date.now() - kept.askedAt < GOOD_FOR_MS;
  }

  function ask(): Promise<Outcome<PasskeyChallenge>> {
    const answer = requestPasskeyChallenge(purpose);
    const mine = { answer, askedAt: Date.now() };
    kept = mine;
    void answer.then((outcome) => {
      if (!outcome.ok && kept === mine) kept = null;
    });
    return answer;
  }

  return {
    prepare: () => {
      if (!isGood()) void ask();
    },
    take: () => {
      const answer = kept !== null && isGood() ? kept.answer : ask();
      kept = null;
      return answer;
    },
  };
}
