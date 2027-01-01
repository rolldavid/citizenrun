import { describe, expect, it, vi } from 'vitest';

import { lendSignIn, signInFirst } from './sign-in-first';

type Done = (isSignedIn: boolean) => void;

describe('a sign-in of the last minutes', () => {
  it('is none where no page has a sheet', async () => {
    await expect(signInFirst()).resolves.toBe(false);
  });

  it('uses the sheet of the last page, and the one before it once that is gone', async () => {
    const first = vi.fn((done: Done) => {
      done(true);
    });
    const second = vi.fn<(done: Done) => void>();
    const leaveFirst = lendSignIn(first);
    const leaveSecond = lendSignIn(second);
    const asked = signInFirst();
    expect(second).toHaveBeenCalledTimes(1);
    // The page goes before the person has signed in.
    leaveSecond();
    await expect(asked).resolves.toBe(false);
    await expect(signInFirst()).resolves.toBe(true);
    leaveFirst();
    await expect(signInFirst()).resolves.toBe(false);
  });

  it('answers one at a time: an older question hears no, and no late answer', async () => {
    const answers: Done[] = [];
    const leave = lendSignIn((done) => {
      answers.push(done);
    });
    const before = signInFirst();
    const now = signInFirst();
    await expect(before).resolves.toBe(false);
    answers[0]?.(false);
    answers[1]?.(true);
    await expect(now).resolves.toBe(true);
    leave();
  });
});
