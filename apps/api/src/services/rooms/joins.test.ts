import { ApiError } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { RoomBusyError } from './gate.ts';
import { inParts } from './joins.ts';

const people = Array.from({ length: 200 }, (_, n) => n);

describe('joins that fail together', () => {
  it('are tried in smaller parts, until what is wrong with one is their answer alone', async () => {
    let tries = 0;
    const answers = await inParts<number, string>(people, (part) => {
      tries += 1;
      return part.includes(77)
        ? Promise.reject(new Error('fixture'))
        : Promise.resolve(part.map((n) => `in ${String(n)}`));
    });
    expect(
      answers.map((answer, n) =>
        answer instanceof Error ? 'wrong' : answer === `in ${String(n)}`,
      ),
    ).toEqual(people.map((n) => (n === 77 ? 'wrong' : true)));
    expect(tries).toBeLessThan(20);
  });

  it('are told to come back when only the room stood in the way, or when it takes too long', async () => {
    const busy = await inParts<number, string>([1], () => Promise.reject(new RoomBusyError()));
    const late = await inParts<number, string>(
      people,
      () => Promise.reject(new Error('fixture')),
      performance.now(),
    );
    for (const answer of [...busy, ...late]) {
      expect(answer).toBeInstanceOf(ApiError);
      expect(answer).toMatchObject({ code: 'unavailable' });
      expect((answer as ApiError).retryAfterSeconds).toBeGreaterThan(0);
    }
    expect(late).toHaveLength(200);
  });
});
