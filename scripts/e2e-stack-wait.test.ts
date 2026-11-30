import { describe, expect, it } from 'vitest';
import {
  SCORE_QUEUES,
  STACK_WAIT_LIMIT_MS,
  STACK_WAIT_QUEUES,
  scoreWaitAction,
  stackWaitAction,
  stackWaitReason,
} from './e2e-stack-wait.ts';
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

describe('stackWaitAction', () => {
  const settled = (currentTileVersions: number, jobs: readonly QueuedJob[] = []) => ({
    jobs,
    currentTileVersions,
  });

  it('waits on the score queues and the pre-warm', () => {
    expect(STACK_WAIT_QUEUES).toEqual(['score.issues', 'score.offices', 'tiles.prewarm']);
  });

  it('done only once one tile version is current', () => {
    expect(stackWaitAction(settled(1), NOW)).toBe('done');
    expect(stackWaitAction(settled(0), NOW)).toBe('wait');
    expect(stackWaitAction(settled(2), NOW)).toBe('wait');
  });

  it('waits while a pre-warm is pending', () => {
    for (const state of ['created', 'retry', 'active'] as const) {
      expect(stackWaitAction(settled(1, [job('tiles.prewarm', state, EARLIER)]), NOW), state).toBe(
        'wait',
      );
    }
  });

  it('never re-drives a pre-warm', () => {
    const later = new Date(NOW.getTime() + 3_600_000);
    expect(stackWaitAction(settled(0, [job('tiles.prewarm', 'created', later)]), NOW)).toBe('wait');
    expect(stackWaitAction(settled(1, [job('tiles.prewarm', 'created', later)]), NOW)).toBe('wait');
  });

  it('the score decision comes first', () => {
    for (const versions of [0, 1, 2]) {
      expect(
        stackWaitAction(settled(versions, [job('score.offices', 'active', EARLIER)]), NOW),
      ).toBe('wait');
    }
    const deferred = [job('score.issues', 'created', LATER), job('score.offices', 'retry', LATER)];
    expect(stackWaitAction(settled(1, deferred), NOW)).toBe('redrive');
    expect(stackWaitAction(settled(0, deferred), NOW)).toBe('redrive');
    expect(
      stackWaitAction(settled(1, [...deferred, job('tiles.prewarm', 'created', EARLIER)]), NOW),
    ).toBe('redrive');
  });

  it('names the condition that did not hold', () => {
    expect(
      stackWaitReason(
        settled(0, [
          job('score.offices', 'active', EARLIER),
          job('score.issues', 'created', EARLIER),
          job('score.offices', 'created', LATER),
          job('tiles.prewarm', 'created', EARLIER),
        ]),
        NOW,
      ),
    ).toBe('score jobs pending: score.issues, score.offices');
    expect(stackWaitReason(settled(0, [job('tiles.prewarm', 'active', EARLIER)]), NOW)).toBe(
      'tiles.prewarm pending',
    );
    expect(stackWaitReason(settled(0), NOW)).toBe('no current tile version (found 0)');
    expect(stackWaitReason(settled(2), NOW)).toBe('no current tile version (found 2)');
    expect(stackWaitReason(settled(1), NOW)).toBe('');
  });

  it('one two-minute limit covers every condition', () => {
    expect(STACK_WAIT_LIMIT_MS).toBe(120000);
  });
});
