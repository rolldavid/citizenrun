import { expectedModel, validateModel } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { feedModelFixture, feedParityFixture, metricsFixture } from './models-poll.fixtures.ts';

const VERSION = '20270104-aaaaaaa';

describe('the fixture models', () => {
  it('each feed model passes validateModel with its parity and metrics', () => {
    for (const name of ['feed_engage', 'feed_deep', 'feed_hide'] as const) {
      const expected = expectedModel(name);
      expect(expected, name).not.toBeNull();
      if (expected === null) {
        continue;
      }
      const code = validateModel(
        JSON.stringify(feedModelFixture(name, VERSION)),
        JSON.stringify(metricsFixture(name, VERSION)),
        JSON.stringify(feedParityFixture(name, VERSION)),
        expected,
      );
      expect(code, name).toBeNull();
    }
  });

  it('the parity file holds 200 rows of the four hand-worked rows', () => {
    const parity = feedParityFixture('feed_engage', VERSION);
    expect(parity.rows).toHaveLength(200);
    expect(new Set(parity.rows.map((row) => JSON.stringify(row))).size).toBe(4);
    expect(parity.model).toEqual({ name: 'feed_engage', version: VERSION });
  });
});
