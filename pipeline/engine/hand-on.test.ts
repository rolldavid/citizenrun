import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { GitHubError } from './github.ts';
import { handOn } from './hand-on.ts';
import { VALVE_STATE_KEY } from './files.ts';
import { CutChainSchema, ValveStateSchema, firstState } from './plan.ts';

const now = new Date('2026-12-30T12:00:00.000Z');
const refusing = (state: string) => ({
  start: () => Promise.reject(new GitHubError('start a.yml', 422)),
  states: () => Promise.resolve(new Map([['a.yml', state]])),
});

describe('the next part of a chain', () => {
  it('starts, and leaves no note', async () => {
    const bucket = createMemoryBucket();
    const github = { ...refusing('active'), start: () => Promise.resolve(1) };
    expect(await handOn({ github, bucket, file: 'a.yml', inputs: { from: 'x' }, now })).toBe(
      'started',
    );
    expect(bucket.keys()).toEqual([]);
  });

  it('is noted when the valve has turned the workflow off, and fails for any other reason', async () => {
    const bucket = createMemoryBucket();
    const input = { bucket, file: 'a.yml', inputs: { from: 'x' }, now };
    await expect(handOn({ ...input, github: refusing('active') })).rejects.toThrow(GitHubError);
    // A person turned it off: nobody would come back to a note.
    await expect(handOn({ ...input, github: refusing('disabled_manually') })).rejects.toThrow(
      GitHubError,
    );
    const at = now.toISOString();
    await bucket.putJson(
      VALVE_STATE_KEY,
      { ...firstState(now), on: false, turned_off: [{ file: 'a.yml', since: at, timers: [] }] },
      ValveStateSchema,
    );
    await expect(handOn({ ...input, github: refusing('active') })).rejects.toThrow(GitHubError);
    expect(bucket.keys()).toEqual([VALVE_STATE_KEY]);
    expect(await handOn({ ...input, github: refusing('disabled_manually') })).toBe('noted');
    expect(
      await bucket.getJson('pipeline-state/engine/cut/a.yml.json', CutChainSchema),
    ).toMatchObject({ file: 'a.yml', inputs: { from: 'x' } });
  });
});
