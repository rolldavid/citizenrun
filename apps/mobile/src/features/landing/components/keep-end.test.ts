import { describe, expect, it } from 'vitest';

import { keepEnd } from './keep-end';

describe('keepEnd', () => {
  it('keeps the last two words together and changes nothing else', () => {
    expect(keepEnd('in a list only you can see.')).toBe('in a list only you can\u00a0see.');
    expect(keepEnd('Explore')).toBe('Explore');
  });
});
