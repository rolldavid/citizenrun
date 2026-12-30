import { afterAll, beforeAll, it } from 'vitest';
import { feedOpen, setFeedOpen } from '../feed-gate.ts';

/**
 * Runs the tests of a file, or of the `describe` it is called in, with the feed open: what the app does
 * after a rollback or a later return. Every other test meets it as the constant says.
 */
export function withFeedOpen(): void {
  beforeAll(() => {
    setFeedOpen(true);
  });
  afterAll(() => {
    setFeedOpen(null);
  });
}

/** One test with the feed open, among tests that meet it as the constant says. */
export function itWithFeedOpen(
  name: string,
  run: () => void | Promise<void>,
  timeoutMs?: number,
): void {
  it(
    name,
    async () => {
      const before = feedOpen();
      setFeedOpen(true);
      try {
        await run();
      } finally {
        setFeedOpen(before);
      }
    },
    timeoutMs,
  );
}
