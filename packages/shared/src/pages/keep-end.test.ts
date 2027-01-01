import { describe, expect, it } from 'vitest';

import { keepEnd, keepSmall, PHONE_END } from './keep-end.ts';

describe('keepEnd', () => {
  it('keeps the last two words together and changes nothing else', () => {
    expect(keepEnd('in a list only you can see.')).toBe('in a list only you can\u00a0see.');
    expect(keepEnd('in a list only you can see.', PHONE_END)).toBe(
      'in a list only\u00a0you\u00a0can\u00a0see.',
    );
    expect(keepEnd('a community discussion.', PHONE_END)).toBe('a community\u00a0discussion.');
    expect(keepEnd('Explore')).toBe('Explore');
  });

  it('keeps the small word of a headline with the words after it', () => {
    expect(keepSmall('Follow it in Campaigns.')).toBe('Follow it in\u00a0Campaigns.');
    expect(keepSmall('See who holds it, and who’s running.')).toBe(
      'See who holds it, and\u00a0who’s running.',
    );
    expect(keepSmall('Know when something changes.')).toBe('Know when something changes.');
  });
});
