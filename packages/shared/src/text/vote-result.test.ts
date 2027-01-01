import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { voteResultWords } from './vote-result.ts';

const t = englishT();

describe('voteResultWords', () => {
  it('says that a vote passed or failed in one form, whatever the source writes', () => {
    for (const written of ['pass', 'Pass', 'passed', 'Passed', 'PASSED', 'Passed.', ' passes ']) {
      expect(voteResultWords(written, t), written).toBe('Passed');
    }
    for (const written of ['fail', 'Fail', 'failed', 'Failed', 'FAILED', 'Failed.', 'fails']) {
      expect(voteResultWords(written, t), written).toBe('Failed');
    }
  });

  it("keeps the source's own words where they say something else, without their full stop", () => {
    for (const written of [
      'Agreed to',
      'Amendment Rejected',
      'Adopted',
      'Bill Passed',
      'Passed, two-thirds required',
      'Motion to pass failed',
      'Sustained',
    ]) {
      expect(voteResultWords(written, t), written).toBe(written);
    }
    expect(voteResultWords('Motion carried 3-1.', t)).toBe('Motion carried 3-1');
  });
});
