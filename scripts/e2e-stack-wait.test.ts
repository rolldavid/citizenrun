import { describe, expect, it } from 'vitest';
import { SCORE_QUEUES, scoreWaitAction } from './e2e-stack-wait.ts';
import type { QueuedJob } from './e2e-stack-wait.ts';

const NOW = new Date('2027-01-15T06:00:00.000Z');
const EARLIER = new Date(NOW.getTime() - 1_000);
const LATER = new Date(NOW.getTime() + 120_000);

function job(name: string, state: QueuedJob['state'], startAfter: Date): QueuedJob {
  return { name, state, startAfter };
}

describe('scoreWaitAction', () => {
  it('waits on both score queues', () => {
    expect(SCORE_QUEUES).toEqual(['score.issues', 'score.offices']);
  });

  it('done when no score job is pending', () => {
    expect(scoreWaitAction([], NOW)).toBe('done');
  });

  it('wait while a job is active', () => {
    expect(scoreWaitAction([job('score.issues', 'active', EARLIER)], NOW)).toBe('wait');
    // An active job holds the civic lock, so the deferred one is not re-driven beside it.
    expect(
      scoreWaitAction(
        [job('score.issues', 'active', EARLIER), job('score.offices', 'created', LATER)],
        NOW,
      ),
    ).toBe('wait');
  });

  it('wait while a pending job is due', () => {
    expect(scoreWaitAction([job('score.offices', 'created', EARLIER)], NOW)).toBe('wait');
    expect(scoreWaitAction([job('score.offices', 'created', NOW)], NOW)).toBe('wait');
    expect(scoreWaitAction([job('score.issues', 'retry', EARLIER)], NOW)).toBe('wait');
    expect(
      scoreWaitAction(
        [job('score.issues', 'created', EARLIER), job('score.offices', 'created', LATER)],
        NOW,
      ),
    ).toBe('wait');
  });

  it('redrive when none is active and every pending job starts later', () => {
    expect(scoreWaitAction([job('score.offices', 'created', LATER)], NOW)).toBe('redrive');
    expect(
      scoreWaitAction(
        [job('score.issues', 'created', LATER), job('score.offices', 'retry', LATER)],
        NOW,
      ),
    ).toBe('redrive');
  });

  it('other queues are ignored', () => {
    expect(scoreWaitAction([job('bundle.load', 'active', EARLIER)], NOW)).toBe('done');
    expect(
      scoreWaitAction(
        [job('ops.heartbeat', 'active', EARLIER), job('score.offices', 'created', LATER)],
        NOW,
      ),
    ).toBe('redrive');
    expect(
      scoreWaitAction(
        [job('tiles.prewarm', 'created', EARLIER), job('score.issues', 'created', EARLIER)],
        NOW,
      ),
    ).toBe('wait');
  });
});
