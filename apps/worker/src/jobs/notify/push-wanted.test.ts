import { describe, expect, it } from 'vitest';
import { pushWanted } from './push-wanted.ts';

const ALL_OFF = { account_notice: { push: false, email: false } };

describe('pushWanted', () => {
  it.each(['way_in_added', 'way_in_requested', 'way_in_removed', 'way_in_not_added'])(
    'is so for %s whatever the settings say',
    (notice) => {
      expect(pushWanted(ALL_OFF, 'account_notice', { notice })).toBe(true);
    },
  );

  it('follows the settings for everything else', () => {
    expect(pushWanted(ALL_OFF, 'account_notice', { notice: 'profile_reset' })).toBe(false);
    expect(pushWanted(ALL_OFF, 'account_notice', null)).toBe(false);
    expect(pushWanted({}, 'account_notice', { notice: 'profile_reset' })).toBe(true);
    // The same word in a notice of another kind turns nothing on.
    const off = { reply: { push: false, email: false } };
    expect(pushWanted(off, 'reply', { notice: 'way_in_added' })).toBe(false);
  });
});
