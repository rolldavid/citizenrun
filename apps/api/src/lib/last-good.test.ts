import { describe, expect, it, vi } from 'vitest';
import { LAST_GOOD_KEEP_MS, LAST_GOOD_MAX, createLastGood } from './last-good.ts';

const NOW = new Date('2027-03-05T12:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const busy = () => Promise.reject(Object.assign(new Error('canceled'), { code: '57014' }));

function setup() {
  const warn = vi.fn();
  const onLastGood = vi.fn();
  return {
    warn,
    onLastGood,
    kept: createLastGood<string>({ logger: { warn } }, 'test.read', (value) => value, onLastGood),
  };
}

describe('createLastGood', () => {
  it('gives the last answer again while the database is busy, up to its age limit', async () => {
    const { warn, onLastGood, kept } = setup();
    await kept.get('a', NOW, () => Promise.resolve('one'));
    expect(onLastGood).not.toHaveBeenCalled();
    expect(await kept.get('a', later(LAST_GOOD_KEEP_MS), busy)).toBe('one');
    expect(onLastGood.mock.calls).toEqual([[later(LAST_GOOD_KEEP_MS)]]);
    expect(warn).toHaveBeenCalledWith('read.last_good', {
      read: 'test.read',
      ageMs: LAST_GOOD_KEEP_MS,
      errorClass: 'Error',
    });
    await expect(kept.get('a', later(LAST_GOOD_KEEP_MS + 1), busy)).rejects.toThrow('canceled');
  });

  it('reads again whenever the database answers', async () => {
    const { warn, kept } = setup();
    await kept.get('a', NOW, () => Promise.resolve('one'));
    expect(await kept.get('a', later(1), () => Promise.resolve('two'))).toBe('two');
    expect(await kept.get('a', later(2), busy)).toBe('two');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('throws with nothing kept for the key, and any error that is not a busy database', async () => {
    const { warn, kept } = setup();
    await kept.get('a', NOW, () => Promise.resolve('one'));
    await expect(kept.get('b', NOW, busy)).rejects.toThrow('canceled');
    await expect(kept.get('a', NOW, () => Promise.reject(new Error('wrong')))).rejects.toThrow(
      'wrong',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives the whole answer now, and only what may be kept of it later', async () => {
    const kept = createLastGood<{ a: number; b: number | null }>(
      { logger: { warn: vi.fn() } },
      'test.read',
      (value) => ({ ...value, b: null }),
      vi.fn(),
    );
    const answer = { a: 1, b: 2 };
    expect(await kept.get('a', NOW, () => Promise.resolve(answer))).toEqual(answer);
    expect(await kept.get('a', NOW, busy)).toEqual({ a: 1, b: null });
  });

  it('keeps a bounded number of answers, dropping the one read longest ago', async () => {
    const { kept } = setup();
    for (let n = 0; n < LAST_GOOD_MAX; n += 1) {
      await kept.get(String(n), NOW, () => Promise.resolve(String(n)));
    }
    await kept.get('0', NOW, () => Promise.resolve('again'));
    await kept.get('new', NOW, () => Promise.resolve('new'));
    expect(await kept.get('0', NOW, busy)).toBe('again');
    await expect(kept.get('1', NOW, busy)).rejects.toThrow('canceled');
  });
});
