import { expect, it } from 'vitest';
import { runCrowd } from './testing/crowd.ts';

// Every new message makes all open apps read at once: over the real endpoints, with the connections of
// one process and a database that is not next door. How long they wait is counted in crowd.test.ts,
// where the machine that runs the test has no part in it.
it('a discussion that hundreds of people have open refuses nobody and leaves nobody behind', async () => {
  const { sends, reads, marks, behind } = await runCrowd({
    readers: 200,
    ms: 4,
    rounds: 2,
    sends: 12,
    counts: false,
  });
  expect(sends).toMatchObject({ asked: 12, refused: 0 });
  expect(reads).toMatchObject({ asked: 600, refused: 0 });
  expect(marks.refused).toBe(0);
  expect(behind).toBe(0);
}, 60_000);
