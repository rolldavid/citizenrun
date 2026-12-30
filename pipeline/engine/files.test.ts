import { ENGINE_SWITCH_KEY, EngineSwitchFileSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { engineAnswer } from './files.ts';

describe('a job that asks whether the engine is on', () => {
  it('is told no only by a file that says so', async () => {
    const bucket = createMemoryBucket();
    expect(await engineAnswer(bucket)).toEqual({ on: true });
    const changed_at = '2026-12-30T08:00:00.000Z';
    await bucket.putJson(
      ENGINE_SWITCH_KEY,
      { version: 1, on: false, changed_at },
      EngineSwitchFileSchema,
    );
    expect(await engineAnswer(bucket)).toEqual({ on: false, since: new Date(changed_at) });
    await bucket.putBytes(ENGINE_SWITCH_KEY, new TextEncoder().encode('off'), 'text/plain');
    expect(await engineAnswer(bucket)).toEqual({ on: true });
    expect(await engineAnswer({ getJson: () => Promise.reject(new Error('no answer')) })).toEqual({
      on: true,
    });
  });
});
